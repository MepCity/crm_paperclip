import { randomUUID } from "node:crypto";
import type { OrgContext } from "@crm/core";
import {
  cloneProfile,
  createRole,
  getProfile,
  listProfiles,
  listRoles,
  putFieldPermissions,
  updateProfile,
} from "@crm/core/access";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@crm/core/errors";
import type { ViewSharing } from "@crm/core/records";
import { addAccessTestMember, createTestOrganization, installTestApps } from "@crm/core/testing";
import {
  HOME_QUEUE_VIEW,
  MAX_QUEUES,
  readableQueueView,
  type WorkQueue,
  type WorkQueueView,
} from "@crm/core/work-queues";
import { beforeAll, describe, expect, it } from "vitest";
import { getRecordService } from "@/lib/records";
import { getModuleScreens } from "@/modules/registry";
import { loadMadeQueue } from "@/modules/workqueue/made-queues";
import { isSuggestedAdded, suggestedAsQueue, suggestedQueues } from "@/modules/workqueue/suggested";
import {
  createQueueView,
  loadQueueLayout,
  queueModuleGate,
  queueViewCounts,
  removeQueueView,
  setQueuePreferences,
  updateQueueView,
} from "./work-queues";

const ONLY_ME: ViewSharing = { access: "only_me", userIds: [], roleIds: [] };
const EVERYONE: ViewSharing = { access: "everyone", userIds: [], roleIds: [] };

describe("work queues", () => {
  let org: Awaited<ReturnType<typeof createTestOrganization>>;
  let member: OrgContext;
  let other: OrgContext;
  /** Leads without their email. */
  let limited: OrgContext;
  /** No leads at all. */
  let closed: OrgContext;
  let managerRole: string;
  let allLeads: string;

  beforeAll(async () => {
    org = await createTestOrganization();
    await installTestApps(org.ctx, "prm", "projects");
    const roles = await listRoles(org.ctx);
    managerRole = roles.find((role) => role.name === "Manager")?.id ?? "";
    const standard = (await listProfiles(org.ctx)).find((profile) => profile.kind === "standard");
    if (!managerRole || !standard) throw new Error("Seeded role or profile missing");
    const hidden = await cloneProfile(org.ctx, { sourceProfileId: standard.id, name: "No email" });
    await putFieldPermissions(org.ctx, {
      profileId: hidden.id,
      module: "Leads",
      fields: [{ field: "Email", access: "hidden" }],
    });
    const { permissions } = await getProfile(org.ctx, standard.id);
    const none = await cloneProfile(org.ctx, { sourceProfileId: standard.id, name: "No leads" });
    const leads = permissions.modules.Leads;
    if (!leads) throw new Error("Leads permissions missing");
    await updateProfile(org.ctx, {
      profileId: none.id,
      permissions: {
        ...permissions,
        modules: {
          ...permissions.modules,
          Leads: { ...leads, view: false, create: false, edit: false, delete: false },
        },
      },
    });
    member = (await addAccessTestMember(org.ctx, { role: "Manager" })).ctx;
    await createRole(org.ctx, { name: "Queue Rep", parentRoleId: managerRole });
    other = (await addAccessTestMember(org.ctx, { role: "Queue Rep" })).ctx;
    limited = (await addAccessTestMember(org.ctx, { profile: hidden.id })).ctx;
    closed = (await addAccessTestMember(org.ctx, { profile: none.id })).ctx;
    const views = await getRecordService(org.ctx).listViews("Leads");
    allLeads = views.find((view) => view.name === "All Leads")?.id ?? "";
    const create = (Owner: string, Last_Name: string) =>
      getRecordService(org.ctx).create("Leads", {
        Last_Name,
        Owner,
        Company: "Queue Co",
        Email: `${Last_Name.toLowerCase()}@example.test`,
      });
    await create(org.ctx.userId, "Boss");
    await create(limited.userId, "Mine");
  });

  const queue = (change: Partial<WorkQueue> = {}): WorkQueue => ({
    id: randomUUID(),
    name: "Leads to call",
    module: "Leads",
    viewId: allLeads,
    ...change,
  });
  const make = async (ctx: OrgContext, sharing = ONLY_ME, queues = [queue()], name = "Team") =>
    (await createQueueView(ctx, { name, sharing, queues })).view;
  const seen = async (ctx: OrgContext, { id }: WorkQueueView) =>
    (await loadQueueLayout(ctx)).views.find((view) => view.id === id);
  const save = (ctx: OrgContext, view: WorkQueueView, change: Partial<WorkQueueView>) => {
    const { name, sharing, queues, revision } = { ...view, ...change };
    return updateQueueView(ctx, view.id, { name, sharing, queues, revision });
  };
  const load = async (ctx: OrgContext, item: WorkQueue) =>
    loadMadeQueue(getRecordService(ctx), await queueModuleGate(ctx), item, 1);
  const viewInput = (sharing: ViewSharing) => ({
    name: `Emails ${randomUUID().slice(0, 8)}`,
    columns: ["Last_Name", "Email"],
    criteria: null,
    sort: null,
    sharing,
  });

  it("keeps an own queue in My Workqueue, for its owner only", async () => {
    const [home] = (await loadQueueLayout(member)).views;
    expect(home).toMatchObject({ id: HOME_QUEUE_VIEW, revision: 0, queues: [], editable: true });
    if (!home) throw new Error("Home missing");
    const own = queue();
    await save(member, home, { queues: [{ ready: "deals" }, own] });
    expect((await loadQueueLayout(member)).views[0]).toMatchObject({
      revision: 1,
      queues: [{ ready: "deals" }, own],
    });
    expect((await loadQueueLayout(other)).views[0]?.queues).toEqual([]);
    expect((await loadQueueLayout(org.ctx)).views[0]?.queues).toEqual([]);
    // Home is personal: it is neither shared nor deleted.
    await expect(save(member, home, { revision: 1, sharing: EVERYONE })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(removeQueueView(member, HOME_QUEUE_VIEW)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("shows a queue view to those it is shared with, and private ones to nobody else", async () => {
    const secret = await make(member);
    expect(await seen(member, secret)).toBeDefined();
    expect(await seen(org.ctx, secret)).toBeUndefined();
    await expect(save(org.ctx, secret, { name: "Taken" })).rejects.toBeInstanceOf(NotFoundError);
    await expect(queueViewCounts(org.ctx, secret.id)).rejects.toBeInstanceOf(NotFoundError);

    const byRole = await make(org.ctx, {
      access: "selected",
      userIds: [],
      roleIds: [managerRole],
    });
    expect(await seen(member, byRole)).toMatchObject({ editable: false });
    expect(await seen(other, byRole)).toBeUndefined();
    const byUser = await make(org.ctx, {
      access: "selected",
      userIds: [other.userId],
      roleIds: [],
    });
    expect(await seen(other, byUser)).toBeDefined();
    expect(await seen(member, byUser)).toBeUndefined();

    // Those who only see it change nothing.
    await expect(save(member, byRole, { name: "Mine" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(removeQueueView(member, byRole.id)).rejects.toBeInstanceOf(ForbiddenError);
    // An administrator looks after shared views of others.
    const shared = await make(member, EVERYONE);
    expect((await save(org.ctx, shared, { name: "Renamed" })).view.name).toBe("Renamed");

    await save(org.ctx, byUser, { sharing: ONLY_ME });
    expect(await seen(other, byUser)).toBeUndefined();
  });

  it("stays inside the organization", async () => {
    const shared = await make(org.ctx, EVERYONE);
    const foreign = await createTestOrganization();
    expect(await seen(foreign.ctx, shared)).toBeUndefined();
    await expect(removeQueueView(foreign.ctx, shared.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      make(org.ctx, { access: "selected", userIds: [foreign.ctx.userId], roleIds: [] }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("reads a shared queue with the rights of its viewer", async () => {
    const list = await getRecordService(org.ctx).createView?.("Leads", viewInput(EVERYONE));
    if (!list) throw new Error("View missing");
    const item = queue({ viewId: list.id });
    const view = await make(org.ctx, EVERYONE, [item]);

    const boss = await load(org.ctx, item);
    if ("problem" in boss) throw new Error(boss.problem);
    expect(boss.count).toBeGreaterThan(1);
    expect(boss.columns.map((field) => field.apiName)).toContain("Email");

    const own = await load(limited, item);
    if ("problem" in own) throw new Error(own.problem);
    expect(own.result.records.map((record) => record.fields.Last_Name)).toEqual(["Mine"]);
    expect(own.count).toBe(1);
    expect(own.columns.map((field) => field.apiName)).toEqual(["Last_Name"]);
    expect(JSON.stringify(own)).not.toContain("@example.test");
    expect(await queueViewCounts(limited, view.id)).toEqual({ [item.id]: 1 });

    expect(await load(closed, item)).toEqual({ id: item.id, problem: "module" });
    expect(await queueViewCounts(closed, view.id)).toEqual({ [item.id]: null });
  });

  it("names a list view that is deleted or not shared any more", async () => {
    const service = getRecordService(org.ctx);
    const list = await service.createView?.("Leads", viewInput(EVERYONE));
    if (!list) throw new Error("View missing");
    const item = queue({ viewId: list.id, name: "Emails" });
    const { view, narrower } = await createQueueView(org.ctx, {
      name: "Shared",
      sharing: EVERYONE,
      queues: [item],
    });
    expect(narrower).toEqual([]);
    expect(await load(member, item)).toMatchObject({ count: 0 });

    await service.updateView?.("Leads", list.id, viewInput(ONLY_ME));
    expect(await load(member, item)).toEqual({ id: item.id, problem: "view" });
    expect(await load(org.ctx, item)).toHaveProperty("count");
    const renamed = await save(org.ctx, view, { name: "Shared again" });
    expect(renamed.narrower).toEqual(["Emails"]);

    await service.deleteView?.("Leads", list.id);
    expect(await load(org.ctx, item)).toEqual({ id: item.id, problem: "view" });
    expect(await queueViewCounts(org.ctx, view.id)).toEqual({ [item.id]: null });
    // The rest of the queue view can still be changed around it.
    const more = await save(org.ctx, renamed.view, { queues: [item, queue()] });
    expect(more.view.queues).toHaveLength(2);
  });

  it("opens a queue of every module", async () => {
    const modules = getModuleScreens().map((screen) => screen.apiName);
    expect(modules).toEqual(
      expect.arrayContaining(["Vendors", "Price_Books", "Sales_Orders", "Purchase_Orders"]),
    );
    for (const module of modules) {
      const [first] = await getRecordService(member).listViews(module);
      const item = queue({ module, viewId: first?.id ?? "" });
      await expect(make(member, ONLY_ME, [item], module), module).resolves.toBeDefined();
      expect(await load(member, item), module).toHaveProperty("count");
    }
  });

  it("refuses queues that cannot be opened and more than the limit", async () => {
    const refused = (ctx: OrgContext, queues: WorkQueue[]) =>
      expect(make(ctx, ONLY_ME, queues)).rejects.toBeInstanceOf(ValidationError);
    await refused(member, [queue({ viewId: "missing" })]);
    await refused(member, [queue({ module: "Nothing" })]);
    await refused(closed, [queue()]);
    const secret = await getRecordService(org.ctx).createView?.("Leads", viewInput(ONLY_ME));
    await refused(member, [queue({ viewId: secret?.id ?? "" })]);
    const twice = queue();
    await refused(member, [twice, twice]);
    await refused(
      member,
      Array.from({ length: MAX_QUEUES + 1 }, () => queue()),
    );
    await expect(make(member, ONLY_ME, [], " ")).rejects.toBeInstanceOf(ValidationError);
  });

  it("keeps the queues made before the other bases existed", async () => {
    const view = await make(member);
    const [old] = view.queues;
    expect(old).not.toHaveProperty("owner");
    const all = await load(org.ctx, old as WorkQueue);
    const mine = await load(org.ctx, { ...(old as WorkQueue), owner: "me" });
    if ("problem" in all || "problem" in mine) throw new Error("Queue not opened");
    // Without a choice a queue shows everybody's records, as it always did.
    expect(all.count).toBeGreaterThan(mine.count);
  });

  it("bases a queue on a date field or on criteria and shows the records of the chosen owner", async () => {
    const date = { field: "Created_Time", comparator: "in_last", count: 1, unit: "hours" } as const;
    const criteria = { field: "Company", comparator: "equal", value: "Queue Co" } as const;
    const based = (change: Partial<WorkQueue>) => {
      const { viewId: _, ...rest } = queue(change);
      return rest;
    };
    const mine = based({ criteria, owner: "me" });
    const recent = based({ date, owner: { userId: limited.userId } });
    const everybodys = based({ criteria });
    const reps = based({ criteria, owner: { userId: limited.userId } });
    const view = await make(org.ctx, EVERYONE, [mine, everybodys, reps, recent]);
    const names = async (ctx: OrgContext, item: WorkQueue) => {
      const loaded = await load(ctx, item);
      return "problem" in loaded
        ? loaded.problem
        : loaded.result.records.map((record) => record.fields.Last_Name).sort();
    };
    expect(await names(org.ctx, mine)).toEqual(["Boss"]);
    expect(await names(org.ctx, everybodys)).toEqual(["Boss", "Mine"]);
    expect(await names(org.ctx, reps)).toEqual(["Mine"]);
    expect(await names(org.ctx, recent)).toEqual(["Mine"]);
    // Everybody gets their own records, and never those they may not open.
    expect(await names(limited, mine)).toEqual(["Mine"]);
    expect(await names(limited, everybodys)).toEqual(["Mine"]);
    expect(await queueViewCounts(org.ctx, view.id)).toEqual({
      [mine.id]: 1,
      [everybodys.id]: 2,
      [reps.id]: 1,
      [recent.id]: 1,
    });
    expect(await queueViewCounts(limited, view.id)).toEqual({
      [mine.id]: 1,
      [everybodys.id]: 1,
      [reps.id]: 1,
      [recent.id]: 1,
    });
    expect(await queueViewCounts(closed, view.id)).toEqual({
      [mine.id]: null,
      [everybodys.id]: null,
      [reps.id]: null,
      [recent.id]: null,
    });
  });

  it("does not tell a reader what a queue filters by a field hidden from them", async () => {
    const { viewId: _, ...item } = queue({
      criteria: { field: "Email", comparator: "contains", value: "boss@" },
    });
    const view = await make(org.ctx, EVERYONE, [item]);
    expect(await load(org.ctx, item)).toMatchObject({ count: 1 });
    expect(await load(limited, item)).toEqual({ id: item.id, problem: "field" });
    expect(await queueViewCounts(limited, view.id)).toEqual({ [item.id]: null });
    const sent = readableQueueView((await seen(limited, view)) as WorkQueueView);
    expect(sent.queues).toEqual([{ id: item.id, name: item.name, module: "Leads" }]);
    // Nor can they make such a queue.
    await expect(make(limited, ONLY_ME, [{ ...item, id: randomUUID() }])).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("refuses a queue without one clear basis", async () => {
    const date = { field: "Created_Time", comparator: "in_last", count: 1, unit: "days" };
    const { viewId: _, ...bare } = queue();
    for (const wrong of [
      bare,
      { ...queue(), date },
      { ...bare, date: { ...date, field: "Nothing" } },
      { ...bare, date: { ...date, field: "Company" } },
      { ...bare, date: { ...date, count: 0 } },
      { ...bare, criteria: { groupOperator: "and", group: [] } },
      { ...bare, criteria: { field: "Company", comparator: "less_than", value: "a" } },
      { ...queue(), owner: { userId: "nobody" } },
    ])
      await expect(
        make(member, ONLY_ME, [wrong as WorkQueue]),
        JSON.stringify(wrong),
      ).rejects.toBeInstanceOf(ValidationError);
  });

  it("adds and opens every suggested queue", async () => {
    const queues = suggestedQueues.map((suggested) => suggestedAsQueue(suggested, suggested.id));
    const view = await make(member, ONLY_ME, queues);
    for (const item of queues) expect(await load(member, item), item.name).toHaveProperty("count");
    const stored = (await seen(member, view))?.queues ?? [];
    expect(suggestedQueues.every((suggested) => isSuggestedAdded(suggested, stored))).toBe(true);
  });

  it("does not overwrite a change made meanwhile", async () => {
    const view = await make(member);
    await save(member, view, { name: "First" });
    await expect(save(member, view, { name: "Second" })).rejects.toBeInstanceOf(ConflictError);
    expect((await seen(member, view))?.name).toBe("First");
  });

  it("stores order, hidden queues and the last choice for each person", async () => {
    const item = queue();
    const view = await make(org.ctx, EVERYONE, [item]);
    await setQueuePreferences(member, { currentView: view.id, currentQueue: item.id });
    await setQueuePreferences(member, {
      viewOrder: [view.id, HOME_QUEUE_VIEW],
      hiddenQueues: [`${view.id}/${item.id}`],
    });
    const mine = await loadQueueLayout(member);
    expect(mine.views[0]?.id).toBe(view.id);
    expect(mine.preferences).toMatchObject({ currentView: view.id, currentQueue: item.id });
    expect(await queueViewCounts(member, view.id)).toEqual({});
    expect(mine.preferences.layout).toBe("category");
    await setQueuePreferences(member, { layout: "list" });
    expect((await loadQueueLayout(member)).preferences).toEqual({
      ...mine.preferences,
      layout: "list",
    });
    expect((await loadQueueLayout(other)).preferences.layout).toBe("category");
    expect((await loadQueueLayout(other)).preferences.hiddenQueues).toEqual([]);
    expect(await queueViewCounts(other, view.id)).toEqual({ [item.id]: 0 });
    await expect(setQueuePreferences(member, { userId: other.userId })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });
});
