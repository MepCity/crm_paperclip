import { type OrgContext, withOrg } from "@crm/core";
import {
  cloneProfile,
  getProfile,
  listProfiles,
  removeTeamMember,
  saveTeamProfile,
  setTeamMembers,
  startProfiles,
  teamModuleSettings,
  updateProfile,
} from "@crm/core/access";
import { listAudit } from "@crm/core/audit-log";
import {
  complianceOverview,
  overviewRecords,
  previewErase,
  recordsOfPerson,
  saveComplianceSettings,
} from "@crm/core/compliance";
import { NO_COMPLIANCE } from "@crm/core/compliance/model";
import { addTestFields, fieldBase, type NewField } from "@crm/core/customization/test-fields";
import type { DashboardComponent } from "@crm/core/dashboards";
import { NotFoundError } from "@crm/core/errors";
import type { HomeComponent } from "@crm/core/home-pages/model";
import { getNotificationService } from "@crm/core/notifications";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getTransferService } from "@/lib/api/transfer-route";
import { getAutomationRules } from "@/lib/automation";
import { getCustomizationService, getGlobalSetService } from "@/lib/customization";
import { runComponents } from "@/lib/dashboards/dashboards";
import { runReportInput } from "@/lib/definitions/reports";
import { runHomeComponents } from "@/lib/home-components";
import { getMadeModules } from "@/lib/made-modules";
import { getRecordHistoryService, getRecordService } from "@/lib/records";
import { getTeamspaces } from "@/lib/teamspaces";
import { requireRecordEdit, requireRecordRead } from "@/server/access/record-guard";
import { noteSettings } from "@/server/audit-log/record";
import { answerQuery } from "@/server/developer/queries";
import { listRecentItems, rememberRecentItem } from "@/server/recent-items";
import { queueModuleGate } from "@/server/work-queues";
import { myRequest, myRequests, requestForm, requestModules, sendRequest } from "./requests";

type Person = Awaited<ReturnType<typeof addAccessTestMember>>;
type Handler = (
  request: Request,
  context: { params: Promise<Record<string, string>> },
) => Promise<Response>;

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
/** One record of each of them; the names are found in whatever a way in answers with. */
const OWNERS = ["administrator", "manager", "member", "participant", "requester"] as const;
type Owner = (typeof OWNERS)[number];
const SHARED = "Leaving";
const nameOf = (owner: string) => `${SHARED} ${owner}zz`;
const seenIn = (answer: unknown): Owner[] => {
  const text = typeof answer === "string" ? answer : (JSON.stringify(answer) ?? "");
  return OWNERS.filter((owner) => text.includes(nameOf(owner)));
};

/** Who reads which records. Everybody but the organization's administrator has a wide profile. */
const READS: Record<string, readonly Owner[]> = {
  organization: OWNERS,
  administrator: OWNERS,
  manager: OWNERS,
  member: OWNERS,
  participant: ["participant"],
  requester: [],
  /** In the teamspace, but not in the module. */
  neighbour: [],
  outsider: [],
};
/** Whose records they change; the same for deleting. */
const CHANGES: Record<string, readonly Owner[]> = { ...READS, member: ["member"] };

describe("the ways to a record of a team module", () => {
  let db: Database;
  let org: Awaited<ReturnType<typeof createTestOrganization>>;
  let wide: string;
  let space: string;
  let module: string;
  const people: Record<string, Person> = {};
  const ids = {} as Record<Owner, string>;

  const actor = (who: string): { ctx: OrgContext; headers: Headers } => {
    const person =
      who === "organization" ? { ctx: org.ctx, headers: org.admin.headers } : people[who];
    if (!person) throw new Error(`Nobody is ${who}`);
    // The context of the next request, which reads the rights again.
    const { accessVersion: _old, ...ctx } = person.ctx;
    return { ctx, headers: person.headers };
  };
  const send = async (
    who: string,
    load: () => Promise<object>,
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    params: Record<string, string> = {},
    body?: unknown,
  ) => {
    const handler = ((await load()) as Record<string, Handler>)[method];
    if (!handler) throw new Error(`${path} has no ${method}`);
    const headers = new Headers(actor(who).headers);
    headers.set("Origin", origin);
    headers.set("X-CRM-ORG", org.org.slug);
    const answer = await handler(
      new Request(new URL(path, origin), {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      { params: Promise.resolve({ module, ...params }) },
    );
    return { status: answer.status, text: await answer.text() };
  };
  const refused = (error: unknown) => {
    const code = (error as { code?: string }).code ?? "";
    if (["not_found", "forbidden", "permission_denied", "validation"].includes(code)) return "";
    throw error;
  };
  /** Asks for each record by its address. */
  const each = async (ask: (id: string, owner: Owner) => Promise<unknown>) =>
    (
      await Promise.all(
        OWNERS.map((owner) => ask(ids[owner], owner).then((answer) => (answer ? [owner] : []))),
      )
    ).flat();
  const all = () => `all-${module.toLowerCase()}`;
  const query = () => new URLSearchParams({ module, cvid: all() });

  const READING: Record<string, (who: string) => Promise<unknown>> = {
    list: async (who) =>
      getRecordService(actor(who).ctx)
        .list(module, { viewId: all(), page: 1, perPage: 50 })
        .catch(refused),
    "list over the address": async (who) =>
      (
        await send(
          who,
          () => import("@/app/crm/v2.2/[module]/bulk/route"),
          "POST",
          `/crm/v2.2/${module}/bulk?${query()}&fields=Name`,
        )
      ).text,
    count: async (who) => {
      const { status, text } = await send(
        who,
        () => import("@/app/crm/v2.2/[module]/actions/count/route"),
        "POST",
        `/crm/v2.2/${module}/actions/count?${query()}`,
        {},
        {},
      );
      return { [status]: status === 200 ? JSON.parse(text).count : 0 };
    },
    groups: async (who) => {
      const { status, text } = await send(
        who,
        () => import("@/app/crm/v2.2/[module]/actions/grouped_counts/route"),
        "POST",
        `/crm/v2.2/${module}/actions/grouped_counts?${query()}&group_by=Created_By`,
        {},
        {},
      );
      const groups: { count: number }[] = status === 200 ? JSON.parse(text).groups : [];
      return { [status]: groups.reduce((sum, { count }) => sum + count, 0) };
    },
    search: async (who) =>
      (
        await send(
          who,
          () => import("@/app/crm/v2.2/actions/search/route"),
          "POST",
          "/crm/v2.2/actions/search",
          {},
          { text: SHARED },
        )
      ).text,
    report: async (who) =>
      runReportInput(actor(who).ctx, {
        ...{ name: "R", description: "", module, columns: ["Name"], folder: "" },
        ...{ criteria: null, aggregates: [], sort: null, grouping: [] },
      }).catch(refused),
    "dashboard component": async (who) =>
      runComponents(
        actor(who).ctx,
        [
          {
            ...{ id: "c", type: "column", title: "C", module, criteria: null, reportId: null },
            ...{ measure: { function: "count" }, dateField: "Created_Time" },
            ...{ grouping: { field: "Name" }, order: "group", limit: null, period: null },
            ...{ compare: false, target: null, rows: [], width: 6, height: 3 },
          } as unknown as DashboardComponent,
        ],
        null,
      ).catch(refused),
    "home page": async (who) =>
      runHomeComponents(actor(who).ctx, [
        { id: "x", title: "", width: 6, height: 2, kind: "view", module, viewId: all() },
      ] as HomeComponent[]),
    "query of a function": async (who) =>
      answerQuery(actor(who).ctx, `select Name from ${module} limit 50`, {}).catch(refused),
    export: async (who) => {
      const job = await send(
        who,
        () => import("@/app/crm/v2.2/[module]/actions/export/route"),
        "POST",
        `/crm/v2.2/${module}/actions/export`,
        {},
        { fields: "all" },
      );
      if (job.status !== 200) return "";
      const exportId = JSON.parse(job.text).id as string;
      return (
        await send(
          who,
          () => import("@/app/crm/v9/settings/exports/[exportId]/download/route"),
          "GET",
          `/crm/v9/settings/exports/${exportId}/download`,
          { exportId },
        )
      ).text;
    },
    record: (who) =>
      each(
        async (recordId) =>
          (
            await send(
              who,
              () => import("@/app/crm/v2.2/[module]/[recordId]/route"),
              "GET",
              `/crm/v2.2/${module}/${recordId}`,
              { recordId },
            )
          ).status === 200,
      ),
    "page of a record": (who) =>
      each((id) =>
        requireRecordRead(actor(who).ctx, module, id).then(
          () => true,
          () => false,
        ),
      ),
    history: (who) =>
      each(
        async (recordId) =>
          (
            await send(
              who,
              () => import("@/app/crm/v9/[module]/[recordId]/timelines/route"),
              "GET",
              `/crm/v9/${module}/${recordId}/timelines`,
              { recordId },
            )
          ).status === 200,
      ),
    "recent items": (who) =>
      each(async (id) => {
        const { ctx } = actor(who);
        const kept = await rememberRecentItem(ctx, { module, id }).then(
          () => true,
          () => false,
        );
        const shown = (await listRecentItems(ctx)).some((item) => item.id === id);
        expect(shown).toBe(kept);
        return shown;
      }),
  };
  /** These answer with something else than names of records. */
  const COUNTS: ReadonlySet<string> = new Set(["count", "groups"]);

  const CHANGING: Record<string, (who: string) => Promise<Owner[]>> = {
    "address of the record": (who) =>
      each(
        async (recordId) =>
          (
            await send(
              who,
              () => import("@/app/crm/v2.2/[module]/[recordId]/route"),
              "PUT",
              `/crm/v2.2/${module}/${recordId}`,
              { recordId },
              { data: [{ Email: "changed@example.test" }] },
            )
          ).status === 200,
      ),
    "guard of the pages": (who) =>
      each((id) =>
        requireRecordEdit(actor(who).ctx, module, id).then(
          () => true,
          () => false,
        ),
      ),
  };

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
    org = await createTestOrganization();
    // Every right an organization can give besides being its administrator: none reaches inside.
    const standard = (await listProfiles(org.ctx)).find(({ kind }) => kind === "standard");
    if (!standard) throw new Error("Standard profile missing");
    const { permissions } = await getProfile(org.ctx, standard.id);
    wide = (await cloneProfile(org.ctx, { sourceProfileId: standard.id, name: "Wide" })).id;
    await updateProfile(org.ctx, {
      profileId: wide,
      permissions: {
        ...permissions,
        admin: Object.fromEntries(
          Object.entries(permissions.admin).map(([key, value]) => [
            key,
            Array.isArray(value) ? value : true,
          ]),
        ) as unknown as typeof permissions.admin,
      },
    });
    for (const who of Object.keys(READS))
      if (who !== "organization")
        people[who] = await addAccessTestMember(org.ctx, { profile: wide });
    const inside = ["administrator", "manager", "member", "participant", "neighbour"];
    space = (
      await getTeamspaces().create(org.ctx, {
        ...{ name: "Office", description: "", icon: "", known: [], adminUserId: org.ctx.userId },
        items: [{ kind: "folder", id: "f1", name: "Requests", links: [] }],
        everyone: false,
        subjects: inside.map((who) => ({ kind: "user" as const, id: actor(who).ctx.userId })),
      })
    ).id;
    module = (
      await getMadeModules(actor("administrator").ctx).createTeam({
        ...{ singular: "Leave", plural: "Leaves", teamspaceId: space, folderId: "f1" },
      })
    ).apiName;
    for (const profile of ["manager", "member", "participant", "requester"] as const)
      await setTeamMembers(
        actor("administrator").ctx,
        module,
        [actor(profile).ctx.userId],
        profile,
      );
    for (const owner of OWNERS) {
      const fields = { Name: nameOf(owner), Email: "first@example.test" };
      ids[owner] =
        owner === "requester"
          ? await sendRequest(actor(owner).ctx, module, fields)
          : (await getRecordService(actor(owner).ctx).create(module, fields)).id;
    }
  });
  afterAll(async () => {
    installRecordPersistence(undefined);
    vi.unstubAllEnvs();
    if (db) await closeDb(db);
  });

  const table = (rights: typeof READS, ways: object) =>
    Object.entries(rights).flatMap(([who, owners]) =>
      Object.keys(ways).map((way) => ({ who, way, owners })),
    );

  it.each(table(READS, READING))(
    "$who reads by way of: $way",
    async ({ who, way, owners: all }) => {
      // Taking records out is a right of its own, which participants start without.
      const owners = way === "export" && who === "participant" ? [] : all;
      const answer = await READING[way]?.(who);
      if (COUNTS.has(way)) {
        const [count] = Object.values(answer as Record<string, number>);
        expect(count).toBe(owners.length);
      } else if (Array.isArray(answer)) expect(answer).toEqual(owners);
      else expect(seenIn(answer)).toEqual(owners);
    },
  );

  it.each(table(CHANGES, CHANGING))("$who changes by way of: $way", async (one) => {
    expect(await CHANGING[one.way]?.(one.who)).toEqual(one.owners);
  });

  it("lets nobody but managers act on many records of others", async () => {
    const act = (who: string, name: "mass_update" | "mass_delete" | "change_owner" | "merge") =>
      send(
        who,
        {
          mass_update: () => import("@/app/crm/v2.2/[module]/actions/mass_update/route"),
          mass_delete: () => import("@/app/crm/v2.2/[module]/actions/mass_delete/route"),
          change_owner: () => import("@/app/crm/v2.2/[module]/actions/change_owner/route"),
          merge: () => import("@/app/crm/v2.2/[module]/actions/merge/route"),
        }[name],
        "POST",
        `/crm/v2.2/${module}/actions/${name}?${query()}`,
        {},
        {
          mass_update: { ids: Object.values(ids), data: [{ Name: "Many" }] },
          mass_delete: { ids: [ids.manager] },
          change_owner: { ids: [ids.manager], owner: { id: actor(who).ctx.userId } },
          merge: { masterId: ids.manager, duplicateIds: [ids.member], values: {} },
        }[name],
      );
    for (const who of ["member", "participant", "requester", "neighbour", "outsider"])
      for (const name of ["mass_update", "mass_delete", "change_owner", "merge"] as const)
        expect([403, 404], `${who} ${name}`).toContain((await act(who, name)).status);
    const kept = await getRecordService(org.ctx).list(module, {
      ...{ viewId: all(), page: 1, perPage: 50 },
    });
    expect(kept.records).toHaveLength(OWNERS.length);
    await getRecordService(actor("manager").ctx).changeOwner(
      module,
      [ids.manager],
      actor("manager").ctx.userId,
    );
  });

  it("refuses new records and files of records to whoever does not open the module", async () => {
    for (const who of ["requester", "neighbour", "outsider"]) {
      const attempts = [
        send(
          who,
          () => import("@/app/crm/v2.2/[module]/route"),
          "POST",
          `/crm/v2.2/${module}`,
          {},
          { data: [{ Name: "Uninvited" }] },
        ),
        send(
          who,
          () => import("@/app/crm/v2.2/[module]/actions/import_sample/route"),
          "GET",
          `/crm/v2.2/${module}/actions/import_sample`,
        ),
        send(
          who,
          () => import("@/app/crm/v2.2/[module]/actions/import/route"),
          "POST",
          `/crm/v2.2/${module}/actions/import`,
          {},
          { uploadId: "none" },
        ),
      ];
      for (const { status, text } of await Promise.all(attempts))
        expect([403, 404], text).toContain(status);
    }
  });

  it("keeps notes and files closed until a profile opens them", async () => {
    const notes = async (who: string) => {
      const records = getRecordService(actor(who).ctx);
      const [view] = await records.listViews("Notes");
      const page = await records.list("Notes", { viewId: view?.id ?? "", page: 1, perPage: 50 });
      return JSON.stringify(page).includes("Zznote");
    };
    const note = (who: string) =>
      getRecordService(actor(who).ctx)
        .create("Notes", { Parent_Id: { module, id: ids.member }, Note_Content: "Zznote" })
        .then(
          () => true,
          () => false,
        );
    const files = async (who: string) =>
      (
        await send(
          who,
          () => import("@/app/crm/v2.2/[module]/[recordId]/Attachments/route"),
          "GET",
          `/crm/v2.2/${module}/${ids.member}/Attachments`,
          { recordId: ids.member },
        )
      ).text.includes("zzfile");
    const { ctx } = actor("administrator");
    const start = startProfiles().member;
    expect(await note("member")).toBe(false);
    const { revision } = await teamModuleSettings(ctx, module);
    const opened = await saveTeamProfile(ctx, module, revision, "member", {
      ...start,
      actions: [
        ...start.actions,
        "notesView",
        "notesCreate",
        "attachmentsView",
        "attachmentsCreate",
      ],
    });
    const link = "https://example.test/zzfile";
    await getRecordService(actor("member").ctx).create("Attachments", {
      ...{ File_Name: link, Size: "0", Parent_Id: { module, id: ids.member } },
      ...{ $type: "link", $link_url: link },
    });
    expect(await files("member")).toBe(true);
    expect([await note("member"), await notes("member")]).toEqual([true, true]);
    for (const who of ["manager", "requester", "neighbour", "outsider"])
      expect([await note(who), await notes(who), await files(who)], who).toEqual([
        ...[false, false, false],
      ]);
    await saveTeamProfile(ctx, module, opened.revision, "member", start);
    expect([await note("member"), await notes("member"), await files("member")]).toEqual([
      ...[false, false, false],
    ]);
  });

  it("applies the fields of the module's own profile", async () => {
    const { ctx } = actor("administrator");
    const start = startProfiles().member;
    const { revision } = await teamModuleSettings(ctx, module);
    const now = await saveTeamProfile(ctx, module, revision, "member", {
      ...start,
      fields: { Email: "hidden" },
    });
    const { fields } = await getRecordService(actor("member").ctx).get(module, ids.member);
    expect(fields).not.toHaveProperty("Email");
    expect(
      (await getRecordService(actor("manager").ctx).get(module, ids.member)).fields,
    ).toHaveProperty("Email");
    await saveTeamProfile(ctx, module, now.revision, "member", start);
  });

  it("tells whoever does not open the module nothing about it", async () => {
    await noteSettings(actor("administrator").ctx, {
      ...{ area: "modules_fields", action: "updated", module, targetId: module },
      targetName: "Leaves",
    });
    for (const who of ["neighbour", "outsider"]) {
      const { ctx } = actor(who);
      const modules = await send(
        who,
        () => import("@/app/crm/v2.2/settings/modules/route"),
        "GET",
        "/crm/v2.2/settings/modules",
      );
      expect(modules.text).not.toContain(module);
      const fields = await send(
        who,
        () => import("@/app/crm/v2.2/settings/fields/route"),
        "GET",
        `/crm/v2.2/settings/fields?module=${module}`,
      );
      expect([403, 404]).toContain(fields.status);
      expect((await queueModuleGate(ctx))(module)).toBe(false);
      const audit = await listAudit(ctx, {}).catch(refused);
      expect(JSON.stringify(audit)).not.toContain("Leaves");
      expect(await requestModules(ctx)).toEqual([]);
    }
  });

  it("keeps the imports and exports of others from whoever does not administer it", async () => {
    // All of them have the right to manage the data of the organization.
    const transfers = getTransferService();
    const jobs: string[] = [];
    for (const who of ["organization", "manager"])
      jobs.push(
        (await transfers.runExport(actor(who).ctx, { module: module as "Leads", fields: "all" }))
          .id,
      );
    const [first, second] = jobs as [string, string];
    const seen = async (who: string) => {
      const listed = (await transfers.listExports(actor(who).ctx)).map(({ id }) => id);
      const opened: string[] = [];
      for (const id of [first, second])
        if (await transfers.downloadExport(actor(who).ctx, id).catch(refused)) opened.push(id);
      expect(opened).toEqual([first, second].filter((id) => listed.includes(id)));
      return opened;
    };
    expect(await seen("administrator")).toEqual([first, second]);
    expect(await seen("manager")).toEqual([second]);
    for (const who of ["member", "participant", "requester", "neighbour", "outsider"])
      expect(await seen(who)).toEqual([]);
  });

  it("shows the people inside to no other manager of the compliance settings", async () => {
    const { revision, ...off } = NO_COMPLIANCE;
    const modules = ["Leads", module];
    await saveComplianceSettings(org.ctx, { ...off, enabled: true, modules }, revision);
    // Records of one person have the same address; the steps before changed some.
    const all = getRecordService(actor("organization").ctx);
    for (const id of Object.values(ids))
      await all.update(module, id, { Email: "same@example.test" });
    const counted = async (who: string) => {
      const { ctx } = actor(who);
      const lead = await getRecordService(ctx).create("Leads", {
        ...{ Last_Name: "Same person", Company: "None", Email: "same@example.test" },
      });
      const overview = await complianceOverview(ctx);
      const records = await overviewRecords(ctx, module, { basis: "not_applicable" }).catch(
        refused,
      );
      expect(seenIn(records)).toEqual(who === "administrator" ? OWNERS : []);
      expect(seenIn(await recordsOfPerson(ctx, "Leads", lead.id))).toEqual(READS[who]);
      const { people: erased } = await previewErase(ctx, "Leads", lead.id);
      expect(erased.filter((one) => one.module === module)).toHaveLength(OWNERS.length);
      expect(seenIn(erased)).toEqual(who === "administrator" ? OWNERS : []);
      return overview.modules.map((one) => one.module);
    };
    expect(await counted("administrator")).toEqual(modules);
    for (const who of ["manager", "participant", "neighbour", "outsider"])
      expect(await counted(who)).toEqual(["Leads"]);
    await saveComplianceSettings(org.ctx, off, revision + 1);
  });

  it("tells nobody else that it uses a global set, but keeps its values there", async () => {
    const values = [{ label: "Red" }, { label: "Blue" }];
    const id = await getGlobalSetService(org.ctx).create({ name: "Shades", values });
    const { ctx } = actor("administrator");
    await addTestFields(org.ctx, module, [
      { ...fieldBase, label: "Shade", apiName: "Shade", dataType: "picklist", globalSet: id },
    ]);
    const { fields } = await getRecordService(ctx).getModuleProjection(module);
    const field = fields.find(({ apiName }) => apiName === "Shade")?.id ?? "";
    await getRecordService(ctx).update(module, ids.administrator, { Shade: "Red" });
    const sets = (who: string) => getGlobalSetService(actor(who).ctx);
    expect((await sets("administrator").read(id)).usedIn).toHaveLength(1);
    for (const who of ["manager", "outsider"]) {
      const { usedIn, revision } = await sets(who).read(id);
      expect(usedIn).toEqual([]);
      expect(JSON.stringify(await sets(who).list())).not.toContain("Leaves");
      expect((await sets(who).impact(id, ["Red"]))[0]?.records).toBe(0);
      const blue = { name: "Shades", values: [{ value: "Blue", label: "Blue" }] };
      const refusal = { fieldErrorTexts: { values: [{ key: "globalSetTeam" }] } };
      await expect(sets(who).save(id, revision, blue)).rejects.toMatchObject(refusal);
      await expect(sets(who).remove(id)).rejects.toMatchObject({
        fieldErrorTexts: { globalSet: [{ key: "globalSetTeam" }] },
      });
      await expect(sets(who).joinImpact(module, field, id)).rejects.toBeTruthy();
      await expect(
        sets(who).createFromField(module, field, "v1:1", { name: "Mine" }),
      ).rejects.toBeInstanceOf(NotFoundError);
    }
  });

  it("does not let a right to automate reach inside", async () => {
    const save = (who: string) =>
      getAutomationRules().saveWorkflow(actor(who).ctx, {
        ...{ module, name: `By ${who}`, description: "", active: true },
        trigger: { kind: "record", on: "create", repeat: true },
        branches: [
          {
            criteria: null,
            actions: [{ kind: "field_update", field: "Email", value: "rule@example.test" }],
            scheduled: [],
          },
        ],
      });
    // The answer for a module that is not there.
    for (const who of ["manager", "member", "participant", "requester", "neighbour", "outsider"])
      await expect(save(who), who).rejects.toMatchObject({ fieldErrors: { module: ["invalid"] } });
    await expect(save("administrator")).resolves.toBeTruthy();
  });

  it("shows a message about a record only while its reader opens the module", async () => {
    const notices = getNotificationService();
    await withOrg(org.ctx, (tx) =>
      notices.notify(tx, org.ctx.orgId, {
        recipients: ["member", "requester", "outsider"].map((who) => actor(who).ctx.userId),
        kind: "workflow_rule",
        subject: { recordModule: module, recordId: ids.member },
        actorUserId: null,
      }),
    );
    expect((await notices.unseenCount(actor("member").ctx)).count).toBe(1);
    for (const who of ["requester", "outsider"])
      expect(await notices.unseenCount(actor(who).ctx)).toEqual({ count: 0 });
  });

  describe("requests", () => {
    it("gives a requester a form, and of the records only their own", async () => {
      const { ctx } = actor("requester");
      expect(await requestModules(ctx)).toEqual([
        { module, singular: "Leave", plural: "Leaves", open: true },
      ]);
      expect((await requestForm(ctx, module)).fields.map(({ apiName }) => apiName)).not.toContain(
        "Owner",
      );
      expect(seenIn(await myRequests(ctx, module))).toEqual(["requester"]);
      const { record } = await myRequest(ctx, module, ids.requester);
      expect(record.fields.Name).toBe(nameOf("requester"));
    });

    it("does not answer to the guessed address of a foreign record", async () => {
      const { ctx } = actor("requester");
      for (const owner of OWNERS.filter((one) => one !== "requester"))
        await expect(myRequest(ctx, module, ids[owner]), owner).rejects.toBeInstanceOf(
          NotFoundError,
        );
      await expect(myRequest(ctx, "Leads", ids.member)).rejects.toBeInstanceOf(NotFoundError);
      // Nor does a request take an owner or a field of the module's people.
      const id = await sendRequest(ctx, module, {
        ...{ Name: "Mine", Owner: actor("member").ctx.userId, Tag: ["x"], Nothing: 1 },
      });
      const { fields } = await getRecordService(org.ctx).get(module, id);
      expect(fields).toMatchObject({ Name: "Mine", Owner: ctx.userId, Created_By: ctx.userId });
      await getRecordService(org.ctx).delete(module, [id]);
    });

    it("keeps a request with who made it when it is given to somebody else", async () => {
      const { ctx } = actor("requester");
      await getRecordService(actor("manager").ctx).changeOwner(
        module,
        [ids.requester],
        actor("manager").ctx.userId,
      );
      expect(seenIn(await myRequests(ctx, module))).toEqual(["requester"]);
      await expect(requireRecordRead(ctx, module, ids.requester)).rejects.toBeTruthy();
      const events = await getRecordHistoryService(ctx)
        .list(module, ids.requester, { perPage: 25 })
        .catch(refused);
      expect(events).toBe("");
    });

    it("is closed to everybody who is no requester there", async () => {
      for (const who of ["organization", "administrator", "member", "neighbour", "outsider"])
        for (const ask of [
          () => myRequests(actor(who).ctx, module),
          () => myRequest(actor(who).ctx, module, ids.requester),
          () => sendRequest(actor(who).ctx, module, { Name: "x" }),
        ])
          await expect(ask(), who).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  it("shows no name of a record through the lookup of another module", async () => {
    const add = async (target: string, to: string) =>
      addTestFields(org.ctx, target, [
        {
          ...fieldBase,
          label: "Link",
          apiName: "Link",
          dataType: "lookup",
          lookup: { module: to },
        },
      ]);
    // Everybody could open such a module; a team module may point to another one.
    const point = async (field: Partial<NewField>) =>
      (await getCustomizationService(actor("organization").ctx).prepare()).execute(
        "Leads",
        {
          expectedRevision: (await getRecordService(org.ctx).getModuleProjection("Leads")).revision,
          command: {
            type: "field.create",
            field: { ...fieldBase, label: "Link", apiName: "Link", ...field } as NewField,
          },
        },
        ["field.create"],
      );
    await expect(point({ dataType: "lookup", lookup: { module } })).rejects.toMatchObject({
      fieldErrorTexts: { lookup: [{ key: "lookupTeamModule" }] },
    });
    // Nor may everybody read a sum over it.
    await add(module, "Leads");
    const count = { module, field: "Link", function: "count" as const };
    await expect(
      point({ dataType: "integer", readOnly: true, rollup: count } as Partial<NewField>),
    ).rejects.toMatchObject({ fieldErrorTexts: { rollup: [{ key: "lookupTeamModule" }] } });
    const other = (
      await getMadeModules(org.ctx).createTeam({
        ...{ singular: "Trip", plural: "Trips", teamspaceId: "default", folderId: null },
      })
    ).apiName;
    await add(other, module);
    await setTeamMembers(org.ctx, other, [actor("outsider").ctx.userId], "manager");
    const { id } = await getRecordService(org.ctx).create(other, {
      ...{ Name: "Trip", Link: { module, id: ids.member } },
    });
    const read = async (who: string) => {
      const answer = await send(
        who,
        () => import("@/app/crm/v2.2/[module]/[recordId]/route"),
        "GET",
        `/crm/v2.2/${other}/${id}`,
        { module: other, recordId: id },
      );
      expect(answer.status).toBe(200);
      return answer.text;
    };
    expect(await read("organization")).toContain(nameOf("member"));
    expect(await read("outsider")).not.toContain(SHARED);
    // Nor can somebody link to a record they do not see, to learn whether it is there.
    await expect(
      getRecordService(actor("outsider").ctx).create(other, {
        ...{ Name: "Guess", Link: { module, id: ids.manager } },
      }),
    ).rejects.toBeTruthy();
  });

  it("ends access at once with the module, the teamspace or the profile", async () => {
    const opens = async (who: string) =>
      seenIn(await READING.list?.(who)).length > 0 &&
      JSON.stringify(await READING.record?.(who)) !== "[]";
    const { ctx } = actor("administrator");
    expect(await opens("member")).toBe(true);
    await removeTeamMember(ctx, module, actor("member").ctx.userId);
    expect(await opens("member")).toBe(false);
    await setTeamMembers(ctx, module, [actor("member").ctx.userId], "member");
    expect(await opens("member")).toBe(true);

    const teamspaces = getTeamspaces();
    const stored = await teamspaces.get(org.ctx, space);
    const saved = (without: string | null) =>
      teamspaces.get(org.ctx, space).then(({ revision }) =>
        teamspaces.update(org.ctx, space, revision, {
          ...{ name: stored.name, description: "", icon: "", known: [] },
          ...{ items: stored.items ?? [], adminUserId: org.ctx.userId, everyone: false },
          subjects: stored.subjects.filter(
            ({ id }) => !without || id !== actor(without).ctx.userId,
          ),
        }),
      );
    await saved("member");
    expect(await opens("member")).toBe(false);
    // The administrator of the module loses it as well, and with it its settings.
    await saved("administrator");
    expect(await opens("administrator")).toBe(false);
    await expect(
      setTeamMembers(actor("administrator").ctx, module, [actor("member").ctx.userId], "manager"),
    ).rejects.toBeInstanceOf(NotFoundError);
    await saved(null);
    expect(await opens("administrator")).toBe(true);
    expect(await opens("member")).toBe(true);

    await setTeamMembers(ctx, module, [actor("member").ctx.userId], "requester");
    expect(await opens("member")).toBe(false);
    expect(seenIn(await myRequests(actor("member").ctx, module))).toEqual(["member"]);
  });

  it("is made in a teamspace of the founder, with the right to", async () => {
    const make = (who: string, teamspaceId: string) =>
      getMadeModules(actor(who).ctx).createTeam({
        ...{ singular: `S ${who}`, plural: `P ${who}`, teamspaceId, folderId: null },
      });
    await expect(make("outsider", space)).rejects.toBeTruthy();
    const made = await make("neighbour", space);
    const settings = await teamModuleSettings(actor("neighbour").ctx, made.apiName);
    expect(settings.members).toMatchObject([
      { userId: actor("neighbour").ctx.userId, profile: "administrator", inTeamspace: true },
    ]);
    await expect(getTeamspaces().remove(actor("organization").ctx, space)).rejects.toBeTruthy();
    // A teamspace cannot take the entry of a module that stands in another one.
    await expect(
      getTeamspaces().create(actor("organization").ctx, {
        ...{ name: "Thief", description: "", icon: "", known: [], adminUserId: org.ctx.userId },
        ...{ items: [{ kind: "link", id: made.apiName }], everyone: true, subjects: [] },
      }),
    ).rejects.toBeTruthy();
    const plain = await addAccessTestMember(actor("organization").ctx);
    await expect(
      getMadeModules(plain.ctx).createTeam({
        ...{ singular: "No", plural: "Nos", teamspaceId: "default", folderId: null },
      }),
    ).rejects.toMatchObject({ code: "permission_denied" });
    await getMadeModules(actor("neighbour").ctx).delete(made.apiName);
    await expect(teamModuleSettings(actor("neighbour").ctx, made.apiName)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("keeps between one and five administrators", async () => {
    const { ctx } = actor("administrator");
    const give = (ids: string[]) => setTeamMembers(ctx, module, ids, "administrator");
    const more: string[] = [];
    const { subjects, ...stored } = await getTeamspaces().get(actor("organization").ctx, space);
    for (let index = 0; index < 5; index += 1)
      more.push((await addAccessTestMember(actor("organization").ctx)).ctx.userId);
    await getTeamspaces().update(actor("organization").ctx, space, stored.revision, {
      ...{ name: stored.name, description: "", icon: "", known: [], everyone: false },
      ...{ items: stored.items ?? [], adminUserId: org.ctx.userId },
      subjects: [...subjects, ...more.map((id) => ({ kind: "user" as const, id }))],
    });
    await expect(give(more)).rejects.toMatchObject({
      fieldErrorTexts: { profile: [{ key: "teamModuleAdministrators" }] },
    });
    await give(more.slice(1));
    const last = async (id: string) => removeTeamMember(ctx, module, id);
    for (const id of more.slice(1)) await last(id);
    await expect(last(ctx.userId)).rejects.toMatchObject({
      fieldErrorTexts: { profile: [{ key: "teamModuleLastAdministrator" }] },
    });
  });
});
