import { type OrgContext, withOrg } from "@crm/core";
import {
  cloneProfile,
  getProfile,
  listProfiles,
  removeTeamMember,
  saveTeamProfile,
  setTeamMembers,
  startProfiles,
  updateProfile,
} from "@crm/core/access";
import { listAudit } from "@crm/core/audit-log";
import type { DashboardComponent } from "@crm/core/dashboards";
import { NotFoundError } from "@crm/core/errors";
import type { HomeComponent } from "@crm/core/home-pages/model";
import { getNotificationService } from "@crm/core/notifications";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getAutomationRules } from "@/lib/automation";
import { getCustomizationService } from "@/lib/customization";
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
const nameOf = (owner: string) => `Zz${owner}zz`;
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
    if (who === "organization") return { ctx: org.ctx, headers: org.admin.headers };
    const person = people[who];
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
    groups: async (who) =>
      (
        await send(
          who,
          () => import("@/app/crm/v2.2/[module]/actions/grouped_counts/route"),
          "POST",
          `/crm/v2.2/${module}/actions/grouped_counts?${query()}&group_by=Name`,
          {},
          {},
        )
      ).text,
    search: async (who) =>
      (
        await send(
          who,
          () => import("@/app/crm/v2.2/actions/search/route"),
          "POST",
          "/crm/v2.2/actions/search",
          {},
          { text: "Zz" },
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
    feeds: (who) =>
      each(
        async (recordId) =>
          (
            await send(
              who,
              () => import("@/app/crm/v2.2/feeds/records/[module]/[recordId]/route"),
              "GET",
              `/crm/v2.2/feeds/records/${module}/${recordId}`,
              { recordId },
            )
          ).status === 200,
      ),
    "wall of feeds": async (who) => {
      const { text } = await send(
        who,
        () => import("@/app/crm/v2.2/feeds/route"),
        "GET",
        "/crm/v2.2/feeds",
      );
      return text;
    },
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
  const COUNTS: ReadonlySet<string> = new Set(["count"]);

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

  it.each(table(READS, READING))("$who reads by way of: $way", async ({ who, way, owners }) => {
    const answer = await READING[way]?.(who);
    if (COUNTS.has(way)) {
      const [count] = Object.values(answer as Record<string, number>);
      expect(count).toBe(owners.length);
    } else if (Array.isArray(answer)) expect(answer).toEqual(owners);
    else expect(seenIn(answer)).toEqual(owners);
  });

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
          mass_update: { ids: Object.values(ids), data: [{ Email: "many@example.test" }] },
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
    expect((await act("manager", "mass_update")).status).toBe(200);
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
    const files = async (who: string) =>
      (
        await send(
          who,
          () => import("@/app/crm/v2.2/[module]/[recordId]/Attachments/route"),
          "GET",
          `/crm/v2.2/${module}/${ids.member}/Attachments`,
          { recordId: ids.member },
        )
      ).status;
    const note = (who: string) =>
      getRecordService(actor(who).ctx)
        .create("Notes", { Parent_Id: { module, id: ids.member }, Note_Content: "Zznote" })
        .then(
          () => true,
          () => false,
        );
    expect([await files("member"), await note("member")]).toEqual([403, false]);
    const { ctx } = actor("administrator");
    const start = startProfiles().member;
    const { revision } = await saveTeamProfile(ctx, module, 1, "member", {
      ...start,
      actions: [...start.actions, "notesView", "notesCreate", "attachmentsView"],
    });
    expect([await files("member"), await note("member")]).toEqual([200, true]);
    expect([await files("manager"), await note("manager")]).toEqual([403, false]);
    await expect(note("outsider")).resolves.toBe(false);
    await saveTeamProfile(ctx, module, revision, "member", start);
    expect(await files("member")).toBe(403);
  });

  it("applies the fields of the module's own profile", async () => {
    const { ctx } = actor("administrator");
    const start = startProfiles().member;
    const now = await saveTeamProfile(ctx, module, 3, "member", {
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
    for (const who of ["manager", "member", "participant", "requester", "neighbour", "outsider"])
      await expect(save(who), who).rejects.toMatchObject({
        code: expect.stringMatching(/not_found|permission_denied|forbidden/),
      });
    await expect(save("administrator")).resolves.toBeTruthy();
  });

  it("shows a message about a record only while its reader opens the module", async () => {
    const notices = getNotificationService();
    await withOrg(org.ctx, (tx) =>
      notices.notify(tx, org.ctx.orgId, {
        recipients: ["member", "requester", "outsider"].map((who) => actor(who).ctx.userId),
        kind: "record_assigned" as never,
        subject: { module, recordId: ids.member, recordName: nameOf("member") } as never,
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

  it("does not let a module of the organization point into a team module", async () => {
    const add = async (target: string, to: string) => {
      const { ctx } = org;
      const revision = fixtureCustomizationPort().readEffectiveSync(ctx.orgId, target).revision;
      return getCustomizationService(ctx).execute(
        target,
        {
          expectedRevision: revision,
          command: {
            type: "field.create",
            field: {
              ...{ label: "Leave", apiName: "Leave_Link", dataType: "lookup" },
              ...{ required: false, readOnly: false, unique: false, massUpdate: false },
              views: { view: true, create: true, edit: true, quickCreate: false },
              lookup: { module: to },
            },
          } as never,
        },
        ["field.create"],
      );
    };
    await expect(add("Leads", module)).rejects.toMatchObject({ code: "validation" });
    await expect(add(module, "Leads")).resolves.toBeTruthy();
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
});
