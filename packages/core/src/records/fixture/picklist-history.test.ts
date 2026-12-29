import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildAccessSnapshot, standardPermissions } from "../../access";
import { CustomizationService } from "../../customization/service";
import {
  addTestFields,
  fieldBase,
  fieldOptions,
  type NewField,
  retireTestField,
} from "../../customization/test-fields";
import { DOTTED_DAY_FIRST_FORMAT } from "../../format";
import { NO_MASKING } from "../../masking/model";
import type { OrgContext } from "../../tenancy/types";
import { parseCsv, serializeCsv } from "../../transfer/csv";
import { exportRecords } from "../../transfer/export";
import { importMetadata } from "../../transfer/import";
import { createTransferService, DEFAULT_TRANSFER_LIMITS } from "../../transfer/service";
import { createFixtureRecordService } from ".";
import { AbmService } from "./abm-service";
import { recordAuditEvents } from "./audit-events";
import { allFields } from "./counting";
import { fixtureCustomizationPort } from "./metadata-projection";
import { loadedStore } from "./open-store";
import { SegmentationService } from "./segmentation-service";

const picklist = {
  ...fieldBase,
  apiName: "Resolution",
  label: "Resolution",
  dataType: "picklist" as const,
  picklist: fieldOptions("open", "closed"),
};
const name = "Resolution_History__History" as const;
const query = { viewId: "all-picklist-history", page: 1, perPage: 10 };
const row = { Last_Name: "Example", Company: "Before", Resolution: "open" };

async function setup() {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgSlug: "history",
    orgName: "History",
    userId: "owner",
    role: "admin",
  };
  let now = new Date("2026-09-01T00:00:00Z");
  const service = createFixtureRecordService(ctx, { now: () => now });
  const customization = new CustomizationService(ctx, fixtureCustomizationPort(), true);
  await addTestFields(ctx, "Leads", [
    picklist,
    { ...picklist, apiName: "Outcome", label: "Outcome" },
  ]);
  const configure = async (enabled: boolean, apiName = "Resolution") => {
    const { fields, revision } = await service.getModuleProjection("Leads");
    const fieldId = fields.find((field) => field.apiName === apiName)?.id ?? "";
    const company = fields.find((field) => field.apiName === "Company")?.id ?? "";
    return customization.execute(
      "Leads",
      {
        expectedRevision: revision,
        command: {
          type: "field.patch",
          fieldId,
          properties: {
            historyTracking: { enabled, label: "Resolution History", fields: [company] },
          },
        },
      },
      ["field.patch"],
    );
  };
  const list = (id: string) =>
    service
      .list(name, {
        ...query,
        filters: { field: "Parent_Id", comparator: "equal", value: id },
      })
      .then(({ records }) => records);
  return {
    ctx,
    service,
    configure,
    list,
    at: (time: string) => {
      now = new Date(time);
    },
  };
}

describe("picklist history", () => {
  it("omits internal stage history from the record audit when a deal is deleted", async () => {
    const { ctx, service } = await setup();
    const account = await service.create("Accounts", { Account_Name: "Example" });
    const deal = await service.create("Deals", {
      Deal_Name: "Example",
      Account_Name: { module: "Accounts", id: account.id },
      Stage: "Qualification",
      Closing_Date: "2027-01-31",
    });
    await service.delete("Deals", [deal.id]);
    const audit = await recordAuditEvents(ctx, {
      action: "deleted",
      module: null,
      actorId: null,
      from: null,
      before: null,
      after: null,
      limit: 20,
    });
    expect(audit.map(({ module, targetId }) => [module, targetId])).toEqual([["Deals", deal.id]]);
  });

  it("offers segmentation and account marketing choices with stored history rows", async () => {
    const { ctx, service, configure, list } = await setup();
    await configure(true);
    const lead = await service.create("Leads", row);
    await service.update("Leads", lead.id, { Resolution: "closed" });
    expect(await list(lead.id)).toHaveLength(2);
    const store = loadedStore(ctx.orgId);
    if (!store) throw new Error("Store missing");
    expect(store.modules.has(name)).toBe(true);
    const fields = allFields(store, ctx.orgId);
    expect(fields.has(name)).toBe(false);
    expect(fields.has("DealHistory")).toBe(false);
    const segments = await new SegmentationService(ctx).choices();
    expect(segments.find(({ module }) => module === "Accounts")?.sources).toEqual(
      expect.arrayContaining([expect.objectContaining({ module: "Deals" })]),
    );
    const { accounts } = await new AbmService(ctx).choices();
    expect(accounts.find(({ module }) => module === "Accounts")?.deals).toEqual(
      expect.arrayContaining([expect.objectContaining({ module: "Deals" })]),
    );
  });

  it("takes post-write snapshots and records only changed values, including clearing the field", async () => {
    const { service, configure, list, at } = await setup();
    const old = await service.create("Leads", row);
    await configure(true);
    expect(await list(old.id)).toEqual([]);
    const lead = await service.create("Leads", row);
    await service.update("Leads", lead.id, { Company: "Unchanged value" });
    at("2026-09-02T06:00:00Z");
    await service.update("Leads", lead.id, { Resolution: "closed", Company: "After" });
    await service.massUpdate("Leads", [old.id, lead.id], { Resolution: "closed" });
    at("2026-09-02T08:00:00Z");
    await service.update("Leads", lead.id, { Resolution: null });
    expect(
      (await list(lead.id)).map(({ fields }) => ({
        value: fields.Resolution,
        moved: fields.Moved_To__s,
        company: fields.Company,
        days: fields.Duration_Days,
        hours: fields.Duration_Hours,
      })),
    ).toEqual([
      { value: null, moved: null, company: "After", days: null, hours: null },
      { value: "closed", moved: null, company: "After", days: 0, hours: 2 },
      { value: "open", moved: "closed", company: "Before", days: 1, hours: 30 },
    ]);
    expect(await list(old.id)).toHaveLength(1);
    await expect(service.create(name, {})).rejects.toMatchObject({ code: "forbidden" });
  });

  it("enforces one tracked field and purges active and deleted history when disabled or retired", async () => {
    const { ctx, service, configure, list } = await setup();
    await configure(true);
    await expect(configure(true, "Outcome")).rejects.toMatchObject({ code: "validation" });
    const lead = await service.create("Leads", row);
    await service.delete("Leads", [lead.id]);
    await configure(false);
    await expect(service.getModule(name)).rejects.toMatchObject({ code: "not_found" });
    await configure(true);
    const entries = (await service.recycleBin.list({ page: 1, perPage: 10 })).entries;
    const entry = entries.find((entry) => entry.recordId === lead.id);
    expect(entry).toBeDefined();
    await service.recycleBin.restore([entry?.id ?? ""]);
    expect(await list(lead.id)).toEqual([]);
    await service.update("Leads", lead.id, { Resolution: "closed" });
    expect(await list(lead.id)).toHaveLength(1);
    await retireTestField(ctx, "Leads", "Resolution");
    await expect(service.getModule(name)).rejects.toMatchObject({ code: "not_found" });
  });

  it("uses parent record access and field visibility for metadata, values and filters", async () => {
    const { ctx, service, configure, list } = await setup();
    await configure(true);
    const lead = await service.create("Leads", row);
    const [history] = await list(lead.id);
    const reader = (hidden: string, publicRead: boolean) =>
      createFixtureRecordService(
        { ...ctx, userId: "reader", role: "member" },
        {
          access: async () =>
            buildAccessSnapshot({
              orgId: ctx.orgId,
              userId: "reader",
              version: 1,
              profile: { id: "profile", kind: "standard", permissions: standardPermissions() },
              fieldRows: [{ module: "Leads", field: hidden, access: "hidden" }],
              roles: [],
              members: [],
              groupMembers: [],
              rules: [],
              defaults: publicRead ? [{ module: "Leads", level: "public_read" }] : [],
            }),
        },
      );
    expect((await reader("Company", false).list(name, query)).records).toEqual([]);
    const visible = reader("Company", true);
    expect((await visible.get(name, history?.id ?? "")).fields).not.toHaveProperty("Company");
    await expect(
      visible.list(name, {
        ...query,
        filters: { field: "Company", comparator: "equal", value: "Before" },
      }),
    ).rejects.toMatchObject({ code: "field_forbidden" });
    await expect(reader("Resolution", true).getModule(name)).rejects.toMatchObject({
      code: "permission_denied",
    });
    await expect(visible.writeImportedHistory?.(name, "job", lead.id, {})).rejects.toMatchObject({
      code: "permission_denied",
    });
  });

  it("shows what other records came to only to those who see all of them", async () => {
    const ctx = { orgId: randomUUID(), orgSlug: "h", orgName: "H", userId: "owner", role: "admin" };
    const owner = createFixtureRecordService(ctx as OrgContext);
    const total = { ...fieldBase, readOnly: true, massUpdate: false };
    await addTestFields(ctx as OrgContext, "Accounts", [
      picklist,
      {
        ...total,
        ...{ apiName: "Total", label: "Total", dataType: "currency" },
        rollup: { module: "Deals", field: "Account_Name", function: "sum", aggregate: "Amount" },
      },
      {
        ...total,
        ...{ apiName: "Twice", label: "Twice", dataType: "double" },
        // biome-ignore lint/suspicious/noTemplateCurlyInString: a formula names its fields this way
        formula: { expression: "${Total} * 2", blank: "empty" },
      },
    ] as NewField[]);
    const { fields, revision } = await owner.getModuleProjection("Accounts");
    const idOf = (apiName: string) => fields.find((field) => field.apiName === apiName)?.id ?? "";
    await new CustomizationService(ctx as OrgContext, fixtureCustomizationPort(), true).execute(
      "Accounts",
      {
        expectedRevision: revision,
        command: {
          type: "field.patch",
          fieldId: idOf("Resolution"),
          properties: {
            historyTracking: {
              enabled: true,
              label: "Resolution History",
              fields: ["Total", "Twice", "Phone"].map(idOf),
            },
          },
        },
      },
      ["field.patch"],
    );
    const account = await owner.create("Accounts", { Account_Name: "Example", Phone: "555" });
    await owner.create("Deals", {
      Deal_Name: "Secret",
      Account_Name: { module: "Accounts", id: account.id },
      Stage: "Qualification",
      Closing_Date: "2027-01-31",
      Amount: 123.45,
    });
    await owner.update("Accounts", account.id, { Resolution: "open" });
    const [kept] = (await owner.list(name, query)).records;
    expect(kept?.fields).toMatchObject({ Total: 123.45, Twice: 246.9, Phone: "555" });

    const reader = (
      deals: "private" | "public_read",
      kind: "standard" | "administrator" = "standard",
    ) =>
      createFixtureRecordService({ ...ctx, userId: "reader", role: "member" } as OrgContext, {
        access: async () =>
          buildAccessSnapshot({
            ...{ orgId: ctx.orgId, userId: "reader", version: 1, fieldRows: [], roles: [] },
            profile: { id: "profile", kind, permissions: standardPermissions() },
            ...{ members: [], groupMembers: [], rules: [] },
            defaults: [
              { module: "Accounts", level: "public_read" },
              { module: "Deals", level: deals },
            ],
          }),
      });
    const outside = reader("private");
    expect((await outside.get("Accounts", account.id)).fields).toMatchObject({
      Total: 0,
      Twice: 0,
    });
    const [seen] = (await outside.list(name, query)).records;
    expect(seen?.fields).toMatchObject({ Phone: "555", Resolution: "open" });
    for (const column of ["Total", "Twice"]) {
      expect(seen?.fields).not.toHaveProperty(column);
      expect((await outside.get(name, kept?.id ?? "")).fields).not.toHaveProperty(column);
      expect((await outside.getModule(name)).fields.map(({ apiName }) => apiName)).not.toContain(
        column,
      );
      for (const asked of [
        { filters: { field: column, comparator: "greater_than" as const, value: 100 } },
        { sort: { field: column, order: "desc" as const } },
      ])
        await expect(outside.list(name, { ...query, ...asked })).rejects.toMatchObject({
          code: "field_forbidden",
        });
    }
    for (const all of [reader("public_read"), reader("private", "administrator")])
      expect((await all.list(name, query)).records[0]?.fields).toMatchObject({
        Total: 123.45,
        Twice: 246.9,
      });
  });

  it("retains history on parent restore and masks copied values using the parent profile", async () => {
    const { ctx, service, configure, list } = await setup();
    await configure(true);
    const lead = await service.create("Leads", row);
    await service.delete("Leads", [lead.id]);
    expect(await list(lead.id)).toHaveLength(0);
    const { entries } = await service.recycleBin.list({ page: 1, perPage: 10 });
    const entry = entries.find((entry) => entry.recordId === lead.id);
    expect(entry).toBeDefined();
    await service.recycleBin.restore([entry?.id ?? ""]);
    expect(await list(lead.id)).toHaveLength(1);
    const reader = createFixtureRecordService(
      { ...ctx, userId: "reader", role: "member" },
      {
        access: async () =>
          buildAccessSnapshot({
            orgId: ctx.orgId,
            userId: "reader",
            version: 1,
            profile: { id: "profile", kind: "standard", permissions: standardPermissions() },
            fieldRows: [],
            roles: [],
            members: [],
            groupMembers: [],
            rules: [],
            defaults: [{ module: "Leads", level: "public_read" }],
            masking: {
              ...NO_MASKING,
              enabled: true,
              fields: {
                Leads: {
                  Company: { style: "full", count: null, profiles: ["profile"], type: "text" },
                },
              },
            },
          }),
      },
    );
    expect((await reader.list(name, query)).records[0]?.fields.Company).toBe("********");
  });

  it("imports historical text, replaces only the parent import seed, and restores it on undo", async () => {
    const { ctx, service, configure, list, at } = await setup();
    await configure(true);
    const importer = createFixtureRecordService(ctx, { source: "import" });
    const lead = await importer.create("Leads", row);
    const changed = await importer.create("Leads", row);
    at("2026-09-03T00:00:00Z");
    await service.update("Leads", changed.id, { Resolution: "closed" });
    const parentBefore = await service.get("Leads", lead.id);
    const seed = await list(lead.id);
    const transfer = createTransferService({
      records: () => service,
      authorize: async () => {},
      listActors: async () => [{ id: ctx.userId, name: "Owner" }],
    });
    const bytes = new TextEncoder().encode(
      serializeCsv(
        ["Parent_Id", "Resolution", "Modified_By", "Modified_Time", "Duration_Hours", "Company"],
        [
          [lead.id, "obsolete", ctx.userId, "2026-08-01T10:00:00Z", "30", "Earlier"],
          [changed.id, "obsolete", ctx.userId, "2026-08-01T10:00:00Z", "30", "Earlier"],
        ],
      ),
    );
    const preview = await transfer.previewImport(ctx, name, {
      name: "history.csv",
      bytes,
      charset: "UTF-8",
    });
    const job = await transfer.runImport(ctx, name, preview.uploadId, {
      mode: "add",
      mapping: preview.suggestedMapping,
      defaults: [],
      ignoreEmptyOnUpdate: false,
    });
    expect(job.counts).toMatchObject({ created: 1, errors: 1 });
    expect(job.rows).toEqual([expect.objectContaining({ code: "history_changed" })]);
    expect(await list(lead.id)).toEqual([
      expect.objectContaining({
        fields: expect.objectContaining({
          Resolution: "obsolete",
          Company: "Earlier",
          Duration_Hours: 30,
        }),
      }),
    ]);
    expect(await service.get("Leads", lead.id)).toEqual(parentBefore);
    await transfer.undoImport(ctx, job.id);
    expect(await list(lead.id)).toEqual(seed);
    expect(await list(changed.id)).toHaveLength(2);
  });

  it("imports DealHistory while preserving the ready columns and adds configured stage fields", async () => {
    const { ctx, service } = await setup();
    expect((await service.getModule("DealHistory")).fields).toHaveLength(12);
    const { fields, revision } = await service.getModuleProjection("Deals");
    const stage = fields.find((field) => field.apiName === "Stage")?.id ?? "";
    const description = fields.find((field) => field.apiName === "Description")?.id ?? "";
    const settings = new CustomizationService(ctx, fixtureCustomizationPort(), true);
    await settings.execute(
      "Deals",
      {
        expectedRevision: revision,
        command: {
          type: "field.patch",
          fieldId: stage,
          properties: {
            historyTracking: {
              label: "Decision history",
              enabled: true,
              fields: [description],
            },
          },
        },
      },
      ["field.patch"],
    );
    const [account] = (
      await service.list("Accounts", { viewId: "all-accounts", page: 1, perPage: 10 })
    ).records;
    const importer = createFixtureRecordService(ctx, { source: "import" });
    const deal = await importer.create("Deals", {
      Deal_Name: "Example",
      Account_Name: { module: "Accounts", id: account?.id ?? "" },
      Closing_Date: "2026-11-15",
      Stage: "Qualification",
      Description: "Initial detail",
    });
    const before = await service.get("Deals", deal.id);
    const dealRows = () =>
      service
        .list("DealHistory", {
          ...query,
          viewId: "all-deal-history",
          filters: { field: "Potential_Name", comparator: "equal", value: deal.id },
        })
        .then(({ records }) => records);
    const seed = await dealRows();
    expect(seed[0]?.fields.Description).toBe("Initial detail");
    expect((await service.getModule("DealHistory")).pluralLabel).toBe("Decision history");
    const transfer = createTransferService({
      records: () => service,
      authorize: async () => {},
      listActors: async () => [{ id: ctx.userId, name: "Owner" }],
    });
    const bytes = new TextEncoder().encode(
      serializeCsv(
        [
          "Potential_Name",
          "Stage",
          "Modified_By",
          "Modified_Time",
          "Duration (Days)",
          "Duration (Hours)",
          "Description",
        ],
        [[deal.id, "old stage", ctx.userId, "2026-08-01T10:00:00Z", "1", "30", "Original"]],
      ),
    );
    const preview = await transfer.previewImport(ctx, "DealHistory", {
      name: "history.csv",
      bytes,
      charset: "UTF-8",
    });
    const job = await transfer.runImport(ctx, "DealHistory", preview.uploadId, {
      mode: "add",
      mapping: preview.suggestedMapping,
      defaults: [],
      ignoreEmptyOnUpdate: false,
    });
    expect(job.counts).toMatchObject({ created: 1, errors: 0 });
    expect((await dealRows())[0]?.fields).toMatchObject({
      Stage: "old stage",
      Stage_Duration_Calendar_Days: 1,
      Description: "Original",
    });
    expect(await service.get("Deals", deal.id)).toEqual(before);
    await transfer.undoImport(ctx, job.id);
    expect(await dealRows()).toEqual(seed);
  });

  it("offers a followed auto number to an import as text", async () => {
    const { service, configure } = await setup();
    await configure(true);
    const shown = await service.getModule(name);
    const [first] = shown.fields;
    if (!first) throw new Error("Missing field.");
    const fields = [
      ...shown.fields,
      { ...first, apiName: "Number", dataType: "autonumber" as const },
    ];
    expect(
      importMetadata({ ...shown, fields }, name).fields.find(({ apiName }) => apiName === "Number"),
    ).toMatchObject({ dataType: "text", readOnly: false });
  });
});

it("exports fractional history hours without rounding the stored duration", async () => {
  const { service, configure, at, list } = await setup();
  await configure(true);
  const lead = await service.create("Leads", row);
  at("2026-09-01T00:06:23.735Z");
  await service.update("Leads", lead.id, { Resolution: "closed" });
  const rows = await list(lead.id);
  const ended = rows.find(({ fields }) => fields.Duration_Hours !== null);
  expect(ended?.fields.Duration_Hours).toBe(383735 / 3600000);
  const field = (await service.getModule(name)).fields.find(
    ({ apiName }) => apiName === "Duration_Hours",
  );
  expect(field).toBeDefined();
  if (!field || !ended) throw new Error("Expected a completed history row.");
  const { file } = await exportRecords(
    service,
    { module: name, fields: "all", ids: [ended.id] },
    [field],
    DEFAULT_TRANSFER_LIMITS,
    { numberFormat: DOTTED_DAY_FIRST_FORMAT },
  );
  const body = new Uint8Array(await new Response(file.stream()).arrayBuffer());
  expect(parseCsv(body, { charset: "UTF-8", maxColumns: 2, maxRows: 2 }).rows).toEqual([
    [ended.id, "0,11"],
  ]);
  expect((await list(lead.id)).find(({ id }) => id === ended.id)?.fields.Duration_Hours).toBe(
    383735 / 3600000,
  );
});
