import type { OrgContext } from "@crm/core";
import {
  cloneProfile,
  listProfiles,
  putFieldPermissions,
  putModuleDefaults,
  updateProfile,
} from "@crm/core/access";
import type { ReportInput } from "@crm/core/definitions";
import { maskingSettings, saveMaskingSettings } from "@crm/core/masking";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { snapshotReport } from "@/modules/reports/joined-definition";
import { isReportOpen } from "@/server/reports/schedules";
import { definitionPorts } from "./definitions/ports";
import { listReportItems, runStoredReport, storedInput } from "./definitions/reports";
import { getRecordService } from "./records";

describe("joined reports in the definition store", () => {
  let db: Database;
  let admin: OrgContext;
  let reader: OrgContext;
  let otherOrg: OrgContext;

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    url.username = "crm_app";
    url.password = "test-runtime";
    vi.stubEnv("CRM_DATABASE_URL", url.toString());
    db = createDb(url.toString());
    const repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
    installRecordPersistence(
      createRecordPersistence({
        repository: async () => repository,
        demoRecords: false,
        firstUser: async (ctx) => ctx.userId,
      }),
    );
    admin = (await createTestOrganization()).ctx;
    otherOrg = (await createTestOrganization()).ctx;

    const profiles = await listProfiles(admin);
    const standard = profiles.find(({ kind }) => kind === "standard");
    const administrator = profiles.find(({ kind }) => kind === "administrator");
    if (!standard || !administrator) throw new Error("Default profiles are missing");
    const profile = await cloneProfile(admin, {
      sourceProfileId: standard.id,
      name: "Restricted reports",
    });
    const accounts = profile.permissions.modules.Accounts;
    if (!accounts) throw new Error("Accounts permissions are missing");
    await updateProfile(admin, {
      profileId: profile.id,
      permissions: {
        ...profile.permissions,
        modules: {
          ...profile.permissions.modules,
          Accounts: { ...accounts, view: false, create: false, edit: false, delete: false },
        },
      },
    });
    await putModuleDefaults(admin, { defaults: [{ module: "Contacts", level: "private" }] });
    await putFieldPermissions(admin, {
      profileId: profile.id,
      module: "Contacts",
      fields: [{ field: "Phone", access: "hidden" }],
    });
    const mask = await maskingSettings(admin);
    await saveMaskingSettings(
      admin,
      {
        exits: mask.exits,
        templates: mask.templates,
        enabled: true,
        fields: {
          Contacts: { Email: { style: "full", count: null, profiles: [administrator.id] } },
        },
      },
      mask.revision,
    );
    reader = (await addAccessTestMember(admin, { profile: profile.id })).ctx;
  });

  afterAll(async () => {
    installRecordPersistence(undefined);
    if (db) await closeDb(db);
    vi.unstubAllEnvs();
  });

  it("reopens independent snapshots and applies viewer, field and tenant permissions to each part", async () => {
    const service = getRecordService(admin);
    const account = await service.create("Accounts", { Account_Name: "Fixture account" });
    await service.create("Contacts", {
      Last_Name: "Joined visible",
      Email: "visible@example.test",
      Phone: "555-0100",
      Owner: reader.userId,
      Account_Name: { module: "Accounts", id: account.id },
    });
    await service.create("Contacts", {
      Last_Name: "Joined private",
      Email: "private@example.test",
    });
    const { reports } = await definitionPorts();
    const base: ReportInput = {
      name: "Contacts source",
      description: "",
      module: "Contacts",
      folder: "Contacts",
      columns: ["Last_Name", "Email", "Phone"],
      criteria: { field: "Last_Name", comparator: "starts_with", value: "Joined " },
      grouping: [],
      aggregates: [],
      sort: null,
    };
    const create = async (input: ReportInput) => {
      const result = await reports.create(admin, input, { idempotencyKey: crypto.randomUUID() });
      if (!result.ok) throw new Error(result.error.code);
      return result.value;
    };
    const source = await create(base);
    const relation = {
      type: "parent",
      module: "Accounts",
      link: "Account_Name",
      include: "all",
    } as const;
    const relatedSource = await create({
      ...base,
      name: "Contacts and accounts",
      related: [relation],
    });
    const input: ReportInput = {
      ...base,
      name: "Joined contacts",
      columns: [],
      criteria: null,
      grouping: [{ field: "Last_Name", direction: "asc" }],
      joined: [snapshotReport(source, source.id), snapshotReport(relatedSource, relatedSource.id)],
    };
    const joined = await create(input);
    expect(await isReportOpen(admin, joined.id)).toBe(true);
    expect(
      await reports.update(
        admin,
        {
          ...base,
          id: source.id,
          columns: ["Last_Name"],
          criteria: null,
          name: "Source renamed",
        },
        { expectedRevision: source.revision },
      ),
    ).toMatchObject({ ok: true });
    expect((await storedInput(admin, joined.id))?.input.joined?.[0]).toEqual(joined.joined?.[0]);

    expect((await listReportItems(reader)).find(({ id }) => id === joined.id)).toMatchObject({
      joined: true,
      canChart: false,
    });
    const result = await runStoredReport(reader, joined.id);
    expect(result?.rowCount).toBe(1);
    expect(result?.joined?.parts[1]).toBeNull();
    expect(result?.notes).toContain("hiddenFields");
    const visible = result?.joined?.parts[0];
    expect(visible?.columns.map(({ field }) => field?.apiName)).toEqual(["Last_Name", "Email"]);
    expect(visible?.rows[0]?.values[0]).toBe("Joined visible");
    expect(visible?.rows[0]?.values[1]).toMatch(/[*•]/);
    expect(JSON.stringify(result)).not.toContain("visible@example.test");
    expect(JSON.stringify(result)).not.toContain("Joined private");
    expect(await storedInput(otherOrg, joined.id)).toBeNull();

    const edit = await reports.update(
      admin,
      {
        ...input,
        id: joined.id,
        joined: input.joined?.map((part, index) =>
          index === 0 ? { ...part, name: "Local title" } : part,
        ),
      },
      { expectedRevision: joined.revision },
    );
    expect(edit.ok && edit.value.joined?.[0]?.name).toBe("Local title");
    expect((await storedInput(admin, source.id))?.input.name).toBe("Source renamed");
    expect((await runStoredReport(admin, joined.id))?.joined?.parts[0]?.name).toBe("Local title");
  });
});
