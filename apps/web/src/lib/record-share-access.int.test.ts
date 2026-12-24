import { type OrgContext, removeMember } from "@crm/core";
import {
  cloneProfile,
  createGroup,
  createRole,
  getProfile,
  listMemberRoles,
  listProfiles,
  listRoleNames,
  putModuleDefaults,
  setMemberAccess,
  updateGroup,
  updateProfile,
} from "@crm/core/access";
import type { HomeComponent } from "@crm/core/home-pages/model";
import { getNotificationService } from "@crm/core/notifications";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import type { ShareMember } from "@crm/core/records/record-shares";
import { installSharerAccess } from "@crm/core/records/sharer-access";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { requireRecordEdit, requireRecordRead } from "@/server/access/record-guard";
import { answerQuery } from "@/server/developer/queries";
import { listRecentItems, rememberRecentItem } from "@/server/recent-items";
import { runReportInput } from "./definitions/reports";
import { getFunctions } from "./functions";
import { runHomeComponents } from "./home-components";
import { memberSnapshot, shareRecord, sharingInformation } from "./record-sharing";
import { getRecordHistoryService, getRecordService } from "./records";
import { getRecycleBinService } from "./recycle-bin";

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const NAME = "Harbourmaster";
const place = { title: "", width: 6, height: 2 };
type Person = Awaited<ReturnType<typeof addAccessTestMember>>;
type Module = { [method: string]: unknown };

const LEVELS = ["read", "read_write", "read_write_delete"] as const;
const PEOPLE = [
  ...["reads", "writes", "owns", "inGroup", "inRole", "former", "outsider", "owner", "leaver"],
] as const;

/** Every way to a record, asked with the rights stored right now. */
describe("a private record that is shared", () => {
  let db: Database;
  let admin: Awaited<ReturnType<typeof createTestOrganization>>;
  const people: Record<(typeof PEOPLE)[number], Person> = {} as never;
  let deal: string;
  let account: string;
  let note: string;
  let group: string;
  let role: string;
  let look: string;

  const allowed = (work: Promise<unknown>) =>
    work.then(
      () => true,
      () => false,
    );
  const call = async (
    { headers }: Person,
    method: string,
    path: string,
    load: Promise<Module>,
    params: object,
    body?: unknown,
  ) =>
    ((await load)[method] as (request: Request, context: unknown) => Promise<Response>)(
      new Request(new URL(path, origin), {
        method,
        headers: {
          Origin: origin,
          cookie: headers.get("cookie") ?? "",
          "X-CRM-ORG": admin.org.slug,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      { params: Promise.resolve(params) },
    );
  const api = {
    record: () => import("@/app/crm/v2.2/[module]/[recordId]/route") as Promise<Module>,
    list: () => import("@/app/crm/v2.2/[module]/bulk/route") as Promise<Module>,
    count: () => import("@/app/crm/v2.2/[module]/actions/count/route") as Promise<Module>,
    search: () => import("@/app/crm/v2.2/actions/search/route") as Promise<Module>,
    files: () => import("@/app/crm/v2.2/[module]/[recordId]/Attachments/route") as Promise<Module>,
    sharing: () => import("@/app/crm/v2.2/[module]/[recordId]/sharing/route") as Promise<Module>,
    export: () => import("@/app/crm/v2.2/[module]/actions/export/route") as Promise<Module>,
    download: () =>
      import("@/app/crm/v9/settings/exports/[exportId]/download/route") as Promise<Module>,
  };
  const listed = async (person: Person, module: string, view: string) => {
    const answer = await call(
      ...([person, "POST", `/crm/v2.2/${module}/bulk?cvid=${view}`, api.list()] as const),
      { module },
      {},
    );
    if (answer.status === 204) return "";
    expect(answer.status).toBe(200);
    return answer.text();
  };
  const report = {
    ...{ name: "R", description: "", module: "Deals", columns: ["Deal_Name"], folder: "" },
    ...{ criteria: null, aggregates: [], sort: null, grouping: [] },
  };
  const home = async (ctx: OrgContext, component: Record<string, unknown>) =>
    (await runHomeComponents(ctx, [{ ...place, id: "x", ...component } as HomeComponent])).x;

  const reading: Record<string, (who: Person) => Promise<boolean>> = {
    page: ({ ctx }) => allowed(requireRecordRead(ctx, "Deals", deal)),
    "record over the API": async (who) => {
      const answer = await call(who, "GET", `/crm/v2.2/Deals/${deal}`, api.record(), {
        ...{ module: "Deals", recordId: deal },
      });
      return answer.status === 200 && (await answer.text()).includes(NAME);
    },
    "list over the API": async (who) => (await listed(who, "Deals", "all-deals")).includes(NAME),
    "count over the API": async (who) => {
      const path = "/crm/v2.2/Deals/actions/count?cvid=all-deals";
      const answer = await call(who, "POST", path, api.count(), { module: "Deals" }, {});
      return ((await answer.json()) as { count: number }).count > 0;
    },
    search: async (who) => {
      const answer = await call(who, "POST", "/crm/v2.2/actions/search", api.search(), {}, {
        text: NAME,
      } as never);
      expect(answer.status).toBe(200);
      return (await answer.text()).includes(deal);
    },
    report: async ({ ctx }) => JSON.stringify(await runReportInput(ctx, report)).includes(NAME),
    query: async ({ ctx }) =>
      (await answerQuery(ctx, `select id from Deals where Deal_Name = '${NAME}'`, {})).rows.length >
      0,
    function: async ({ ctx }) =>
      (await getFunctions().runForButton(ctx, { functionId: look })).result === true,
    "home page list": async ({ ctx }) => {
      const result = await home(ctx, { kind: "view", module: "Deals", viewId: "all-deals" });
      return result?.state === "records" && result.table.rowCount > 0;
    },
    "dashboard number": async ({ ctx }) => {
      const result = await home(ctx, {
        ...{ kind: "dashboard", dashboardId: "org-overview", componentId: "dealsInPipeline" },
      });
      if (result?.state !== "dashboard" || result.result.state !== "ready")
        throw new Error("The number was not computed");
      return (result.result.count ?? 0) > 0;
    },
    "recent items": async ({ ctx }) => {
      const kept = await allowed(rememberRecentItem(ctx, { module: "Deals", id: deal }));
      const shown = (await listRecentItems(ctx)).some(({ id }) => id === deal);
      expect(shown).toBe(kept);
      return shown;
    },
    export: async (who) => {
      const start = await call(
        ...([who, "POST", "/crm/v2.2/Deals/actions/export", api.export()] as const),
        { module: "Deals" },
        { fields: "all" },
      );
      const { id } = (await start.json()) as { id: string };
      const path = `/crm/v9/settings/exports/${id}/download`;
      const file = await call(who, "GET", path, api.download(), { exportId: id });
      expect(file.status).toBe(200);
      return (await file.text()).includes(NAME);
    },
    notes: ({ ctx }) => allowed(getRecordService(ctx).get("Notes", note)),
    attachments: async (who) => {
      const path = `/crm/v2.2/Deals/${deal}/Attachments`;
      const params = { module: "Deals", recordId: deal };
      return (await call(who, "GET", path, api.files(), params)).status < 300;
    },
    history: ({ ctx }) =>
      allowed(getRecordHistoryService(ctx).list("Deals", deal, { perPage: 20 })),
    "stage history": async ({ ctx }) =>
      (await getRecordService(ctx).readAll("DealHistory", { fields: ["Stage"] })).length > 0,
    "contact roles": async ({ ctx }) =>
      (await getRecordService(ctx).readAll("Contact_Roles", { fields: ["Contact_Role"] })).length >
      0,
    sharing: async (who) => {
      const path = `/crm/v2.2/Deals/${deal}/sharing`;
      const params = { module: "Deals", recordId: deal };
      return (await call(who, "GET", path, api.sharing(), params)).status === 200;
    },
  };
  const put = (who: Person, body: object) =>
    call(
      ...([who, "PUT", `/crm/v2.2/Deals/${deal}`, api.record()] as const),
      { module: "Deals", recordId: deal },
      body,
    );
  const writing: Record<string, (who: Person) => Promise<boolean>> = {
    page: ({ ctx }) => allowed(requireRecordEdit(ctx, "Deals", deal)),
    field: ({ ctx }) =>
      allowed(getRecordService(ctx).update("Deals", deal, { Next_Step: `Call ${ctx.userId}` })),
    "many records": ({ ctx }) =>
      allowed(getRecordService(ctx).massUpdate("Deals", [deal], { Next_Step: ctx.userId })),
    "field over the API": async (who) =>
      (await put(who, { data: [{ Next_Step: `Mail ${who.ctx.userId}` }] })).status === 200,
  };
  const owning: Record<string, (who: Person) => Promise<boolean>> = {
    owner: async ({ ctx }) => {
      const done = await allowed(getRecordService(ctx).changeOwner("Deals", [deal], ctx.userId));
      if (done)
        await getRecordService(admin.ctx).changeOwner("Deals", [deal], people.owner.ctx.userId);
      return done;
    },
    "owner as a field": async ({ ctx }) => {
      const service = getRecordService(ctx);
      const done = await allowed(service.update("Deals", deal, { Owner: ctx.userId } as never));
      if (done)
        await getRecordService(admin.ctx).changeOwner("Deals", [deal], people.owner.ctx.userId);
      return done;
    },
    delete: async ({ ctx }) => {
      const done = await allowed(getRecordService(ctx).delete("Deals", [deal]));
      if (done) {
        const bin = getRecycleBinService(admin.ctx);
        const { entries } = await bin.list();
        await bin.restore(entries.map(({ id }) => id));
      }
      return done;
    },
  };
  const passingOn = ({ ctx }: Person) =>
    allowed(getRecordService(ctx).sharing.save("Deals", deal, everybody(null)));
  const everybody = (revision: string | null) =>
    ({ type: "public", revision, level: "read" }) as const;

  type Entry = Partial<ShareMember> & { id: string };
  const share = async (
    members: Entry[],
    { module = "Deals", id = deal, by = people.owner, notify = false } = {},
  ) => {
    const before = await getRecordService(by.ctx).sharing.info(module, id);
    return shareRecord(
      by.ctx,
      module,
      id,
      {
        type: "private",
        revision: before.share?.revision ?? null,
        members: members.map((one) => ({ kind: "user", level: "read", related: false, ...one })),
      },
      notify,
    );
  };
  const usual = (): Entry[] => [
    { id: people.reads.ctx.userId, level: "read" },
    { id: people.writes.ctx.userId, level: "read_write" },
    { id: people.owns.ctx.userId, level: "read_write_delete" },
    { kind: "group", id: group, level: "read_write" },
    { kind: "role", id: role, level: "read" },
    { id: people.leaver.ctx.userId, level: "read" },
  ];

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    url.username = "crm_app";
    url.password = "test-runtime";
    // Dashboards and reports open their own restricted connection.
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
    installSharerAccess(memberSnapshot);
    admin = await createTestOrganization();
    const profile = (await listProfiles(admin.ctx)).find(({ kind }) => kind === "standard");
    const roles = await listRoleNames(admin.ctx);
    const top = roles.find(({ name }) => name !== "Manager")?.id ?? "";
    role = (await createRole(admin.ctx, { name: "Pilots", parentRoleId: top })).id;
    for (const name of PEOPLE)
      people[name] = await addAccessTestMember(admin.ctx, {
        profile: profile?.id,
        ...(name === "inRole" ? { role: "Pilots" } : {}),
      });
    group = (
      await createGroup(admin.ctx, {
        name: "Crew",
        members: [{ kind: "user", id: people.inGroup.ctx.userId }],
      })
    ).id;
    const records = getRecordService(admin.ctx);
    account = (await records.create("Accounts", { Account_Name: "Port" })).id;
    const contact = await records.create("Contacts", {
      ...{ Last_Name: "Captain", Account_Name: { module: "Accounts", id: account } },
    });
    const owner = getRecordService(people.owner.ctx);
    deal = (
      await records.create("Deals", {
        ...{ Deal_Name: NAME, Stage: "Qualification", Closing_Date: "2027-01-01", Amount: 1000 },
        ...{ Account_Name: { module: "Accounts", id: account }, Owner: people.owner.ctx.userId },
      } as never)
    ).id;
    await owner.update("Deals", deal, { Stage: "Needs Analysis" });
    note = (
      await owner.create("Notes", {
        ...{ Note_Title: "Plan", Note_Content: "Text", Parent_Id: { module: "Deals", id: deal } },
      } as never)
    ).id;
    await records.create("Contact_Roles", {
      ...{ Deal: { module: "Deals", id: deal }, Contact: { module: "Contacts", id: contact.id } },
      Contact_Role: "Evaluator",
    } as never);
    const functions = getFunctions();
    const made = await functions.create(admin.ctx, {
      ...{ name: "Look", apiName: "look", description: "", category: "button" },
    });
    await functions.save(
      admin.ctx,
      made.id,
      {
        code: `try { return crm.get("Deals", "${deal}").id === "${deal}" } catch (e) { return false }`,
        arguments: [],
      },
      made.revision,
    );
    look = made.id;
    await share([...usual(), { id: people.former.ctx.userId, level: "read_write" }]);
  });
  afterAll(async () => {
    installRecordPersistence(undefined);
    installSharerAccess(undefined);
    vi.unstubAllEnvs();
    if (db) await closeDb(db);
  });

  const over = async (ways: typeof reading, who: Person) => {
    const found: Record<string, boolean> = {};
    // One after the other: a write must not see the state in the middle of another one.
    for (const [name, open] of Object.entries(ways)) found[name] = await open(who);
    return found;
  };
  const all = (ways: typeof reading, open: boolean) =>
    Object.fromEntries(Object.keys(ways).map((name) => [name, open]));

  it("was open to the former member before, for reading and writing", async () => {
    expect(await over(reading, people.former)).toEqual(all(reading, true));
    expect(await over(writing, people.former)).toEqual(all(writing, true));
    await share(usual());
  });

  it.each([
    ["one who reads", "reads", [true, false, false]],
    ["one who reads and writes", "writes", [true, true, false]],
    ["one with full access", "owns", [true, true, true]],
    ["a member of the group", "inGroup", [true, true, false]],
    ["a member of the role", "inRole", [true, false, false]],
    ["one it was taken back from", "former", [false, false, false]],
    ["an outsider", "outsider", [false, false, false]],
  ] as const)("opens for %s what the share says", async (_name, key, [read, write, own]) => {
    const who = people[key];
    expect(await over(reading, who)).toEqual(all(reading, read));
    expect(await over(writing, who)).toEqual(all(writing, write));
    expect(await over(owning, who)).toEqual(all(owning, own));
    // Nobody passes on what was shared with them, not even with full access.
    expect(await passingOn(who)).toBe(false);
    // The account of the deal has rights of its own.
    expect(await allowed(getRecordService(who.ctx).get("Accounts", account))).toBe(false);
  });

  it("follows groups and roles at once", async () => {
    const { inGroup, inRole, outsider } = people;
    const manager = (await listRoleNames(admin.ctx)).find(({ name }) => name === "Manager");
    const profileId = (await listProfiles(admin.ctx)).find(({ kind }) => kind === "standard")?.id;
    const move = (userId: string, roleId = "") =>
      setMemberAccess(admin.ctx, { userId, roleId, profileId: profileId ?? "" });
    await updateGroup(admin.ctx, {
      groupId: group,
      members: [{ kind: "user", id: outsider.ctx.userId }],
    });
    await move(inRole.ctx.userId, manager?.id);
    expect(await over(reading, inGroup)).toEqual(all(reading, false));
    expect(await over(reading, inRole)).toEqual(all(reading, false));
    expect(await over(reading, outsider)).toEqual(all(reading, true));
    await updateGroup(admin.ctx, {
      groupId: group,
      members: [{ kind: "user", id: inGroup.ctx.userId }],
    });
    await move(inRole.ctx.userId, role);
    expect(await over(reading, outsider)).toEqual(all(reading, false));
    expect(await over(reading, inRole)).toEqual(all(reading, true));
  });

  it("opens the related records only with the box, and only what the sharer opens", async () => {
    const { owner, reads } = people;
    const mine = getRecordService(owner.ctx);
    const parent = await mine.create("Accounts", { Account_Name: "Shipyard" });
    const link = { module: "Accounts", id: parent.id } as never;
    const child = await mine.create("Contacts", { Last_Name: "Mate", Account_Name: link });
    const foreign = await getRecordService(people.outsider.ctx).create("Contacts", {
      Last_Name: "Stranger",
    });
    await getRecordService(admin.ctx).update("Contacts", foreign.id, { Account_Name: link });
    const opens = async () =>
      Promise.all(
        [
          ["Accounts", parent.id],
          ["Contacts", child.id],
          ["Contacts", foreign.id],
        ].map(([module = "", id = ""]) => allowed(getRecordService(reads.ctx).get(module, id))),
      );
    const target = { module: "Accounts", id: parent.id };
    await share([{ id: reads.ctx.userId }], target);
    expect(await opens()).toEqual([true, false, false]);
    await share([{ id: reads.ctx.userId, related: true }], target);
    expect(await opens()).toEqual([true, true, false]);
    await mine.sharing.revoke("Accounts", parent.id);
    expect(await opens()).toEqual([false, false, false]);
  });

  it("tells new people once, without the name of the record", async () => {
    const { outsider, reads } = people;
    const heard = async ({ ctx }: Person) =>
      (await getNotificationService().list(ctx, { limit: 20 } as never)).items.filter(
        ({ kind }) => kind === "record_shared",
      );
    await share([...usual(), { id: outsider.ctx.userId }], { notify: true });
    const [notice, ...more] = await heard(outsider);
    expect(more).toEqual([]);
    expect(notice?.subject).toEqual({ recordModule: "Deals", recordId: deal });
    expect(await heard(reads)).toEqual([]);
    await share([...usual(), { id: outsider.ctx.userId, level: "read_write" }], { notify: true });
    expect(await heard(outsider)).toHaveLength(1);
    await share(usual());
  });

  it("keeps out other organizations and who has left", async () => {
    const stranger = await createTestOrganization();
    const { page, report: reported, query, notes, history } = reading;
    const ways = { page, reported, query, notes, history } as typeof reading;
    expect(await over(ways, stranger as never)).toEqual(all(ways, false));
    await expect(share([...usual(), { id: stranger.ctx.userId }])).rejects.toMatchObject({
      name: "ValidationError",
    });
    const { leaver } = people;
    expect(await allowed(getRecordService(leaver.ctx).get("Deals", deal))).toBe(true);
    await removeMember(admin.ctx, { userId: leaver.ctx.userId });
    expect(await allowed(requireRecordRead(leaver.ctx, "Deals", deal))).toBe(false);
    await share(usual().slice(0, -1));
  });

  it("gives no more than the profile and the fields allow", async () => {
    const { owns } = people;
    const summary = (await listProfiles(admin.ctx)).find(({ kind }) => kind === "standard");
    const { permissions } = await getProfile(admin.ctx, summary?.id ?? "");
    const changed = structuredClone(permissions);
    const rights = changed.modules.Deals;
    if (!rights) throw new Error("No rights for deals");
    Object.assign(rights, { edit: false, delete: false });
    await updateProfile(admin.ctx, { profileId: summary?.id ?? "", permissions: changed });
    expect(await over(reading, owns)).toEqual(all(reading, true));
    // The same as for the owner: the profile is asked where a request comes in.
    const own = await over(writing, people.owner);
    expect(own).toMatchObject({ page: false, "field over the API": false });
    expect(await over(writing, owns)).toEqual(own);
    await updateProfile(admin.ctx, { profileId: summary?.id ?? "", permissions });
  });

  it("offers only the people a list of users offers, and whoever has the record already", async () => {
    const { owner, reads } = people;
    const { userId } = owner.ctx;
    const standard = (await listProfiles(admin.ctx)).find(({ kind }) => kind === "standard");
    const source = { sourceProfileId: standard?.id ?? "", name: "Own people" };
    const own = await cloneProfile(admin.ctx, source);
    const permissions = structuredClone(own.permissions);
    permissions.tools.onlyListSubordinates = true;
    await updateProfile(admin.ctx, { profileId: own.id, permissions });
    const roleId = (await listMemberRoles(admin.ctx)).find((one) => one.userId === userId)?.roleId;
    const move = (profileId = "") =>
      setMemberAccess(admin.ctx, { userId, roleId: roleId ?? "", profileId });
    const offered = async () =>
      (await sharingInformation(owner.ctx, "Deals", deal)).people?.user.map(({ id }) => id).sort();
    await share([{ id: reads.ctx.userId }]);
    expect((await offered())?.length).toBeGreaterThan(5);
    await move(own.id);
    expect(await offered()).toEqual([owner.ctx.userId, reads.ctx.userId].sort());
    await move(standard?.id);
    await share(usual().slice(0, -1));
  });

  it.each(LEVELS)("opens for everybody at the level %s", async (level) => {
    const { owner, outsider } = people;
    const service = getRecordService(owner.ctx).sharing;
    const { share: before } = await service.info("Deals", deal);
    const input = { ...everybody(before?.revision ?? null), level };
    await service.save("Deals", deal, input);
    expect(await over(reading, outsider)).toEqual(all(reading, true));
    expect(await over(writing, outsider)).toEqual(all(writing, level !== "read"));
    expect(await over(owning, outsider)).toEqual(all(owning, level === "read_write_delete"));
  });

  it("closes everywhere at once when it is revoked, and keeps nothing for a public module", async () => {
    const { owner, outsider, reads } = people;
    const path = `/crm/v2.2/Deals/${deal}/sharing`;
    const params = { module: "Deals", recordId: deal };
    expect((await call(owner, "DELETE", path, api.sharing(), params)).status).toBe(200);
    for (const who of [reads, outsider])
      expect(await over(reading, who)).toEqual(all(reading, false));
    await putModuleDefaults(admin.ctx, {
      defaults: [{ module: "Deals", level: "public_read_write" }],
    });
    expect((await getRecordService(owner.ctx).sharing.info("Deals", deal)).refusal).toBe("open");
    expect(await allowed(share(usual().slice(0, 1)))).toBe(false);
  });
});
