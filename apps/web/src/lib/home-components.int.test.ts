import type { OrgContext } from "@crm/core";
import {
  cloneProfile,
  getProfile,
  listProfiles,
  putFieldPermissions,
  updateProfile,
} from "@crm/core/access";
import { build } from "@crm/core/canvas/build";
import { DEFAULT_ORGANIZATION_TIME_ZONE, zonedDay } from "@crm/core/format";
import {
  CLASSIC_COMPONENTS,
  type HomeComponent,
  MANAGER_COMPONENTS,
  MANAGER_HOME_DASHBOARD,
  OWN_COMPONENTS,
} from "@crm/core/home-pages/model";
import { createQuery } from "@crm/core/queries";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { READY_TITLES } from "@/modules/analytics/ready-made";
import type { HomeResult } from "@/modules/home/port";
import { READY_MADE_REPORTS } from "@/modules/reports/ready-made";
import { getCanvas } from "./canvas";
import { homeChoices } from "./home-choices";
import { runHomeComponents } from "./home-components";
import { getHomePages } from "./home-pages";
import { getRecordService } from "./records";

const place = { title: "", width: 6, height: 2 };
const leads: HomeComponent = {
  ...place,
  id: "l",
  kind: "view",
  module: "Leads",
  viewId: "all-leads",
};
const kpi: HomeComponent = {
  ...place,
  id: "k",
  kind: "dashboard",
  dashboardId: "org-overview",
  componentId: "leadsThisMonth",
};
const report: HomeComponent = {
  ...place,
  id: "r",
  kind: "report",
  reportId: READY_MADE_REPORTS.find(({ input }) => input.module === "Leads")?.id ?? "",
};

/** The same page, looked at by people with different rights. */
describe("components of a home page", () => {
  let admin: OrgContext;
  /** Sees only their own leads, and not their email. */
  let limited: OrgContext;
  /** Opens neither leads nor reports nor dashboards. */
  let closed: OrgContext;
  let privateView: string;

  let db: Database;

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
    admin = (await createTestOrganization()).ctx;
    const profiles = await listProfiles(admin);
    const standard = profiles.find(({ kind }) => kind === "standard")?.id as string;
    const hidden = await cloneProfile(admin, { sourceProfileId: standard, name: "No email" });
    await putFieldPermissions(admin, {
      profileId: hidden.id,
      module: "Leads",
      fields: [{ field: "Email", access: "hidden" }],
    });
    const none = await cloneProfile(admin, { sourceProfileId: standard, name: "Nothing" });
    const { permissions } = await getProfile(admin, standard);
    const module = permissions.modules.Leads;
    if (!module) throw new Error("Leads permissions missing");
    await updateProfile(admin, {
      profileId: none.id,
      permissions: {
        ...permissions,
        modules: {
          ...permissions.modules,
          Leads: { ...module, view: false, create: false, edit: false, delete: false },
        },
        features: {
          ...permissions.features,
          reports: { ...permissions.features.reports, view: false, manage: false, export: false },
          analytics: {
            ...permissions.features.analytics,
            view: false,
            manage: false,
            export: false,
          },
        },
      },
    });
    limited = (await addAccessTestMember(admin, { profile: hidden.id })).ctx;
    closed = (await addAccessTestMember(admin, { profile: none.id })).ctx;
    const create = (Owner: string, Last_Name: string) =>
      getRecordService(admin).create("Leads", {
        Last_Name,
        Owner,
        Company: "Home Co",
        Email: `${Last_Name.toLowerCase()}@example.test`,
      });
    await create(admin.userId, "Boss");
    await create(limited.userId, "Mine");
    const view = await getRecordService(admin).createView?.("Leads", {
      name: "Private",
      columns: ["Last_Name"],
      criteria: null,
      sort: null,
      sharing: { access: "only_me", userIds: [], roleIds: [] },
    });
    if (!view) throw new Error("View missing");
    privateView = view.id;
  });
  afterAll(async () => {
    installRecordPersistence(undefined);
    vi.unstubAllEnvs();
    if (db) await closeDb(db);
  });

  it("draws every component of the ready-made manager's page", async () => {
    const results = await runHomeComponents(admin, MANAGER_COMPONENTS);
    expect(Object.keys(results)).toEqual(MANAGER_COMPONENTS.map(({ id }) => id));
    for (const [id, result] of Object.entries(results)) {
      if (result.state !== "dashboard") throw new Error(`${id}: ${JSON.stringify(result)}`);
      expect(result, id).toMatchObject({ dashboardId: MANAGER_HOME_DASHBOARD, component: { id } });
      expect(READY_TITLES.has(id), id).toBe(true);
      if (result.result.state === "unavailable") throw new Error(`${id}: ${result.result.reason}`);
    }
    expect(await runHomeComponents(closed, MANAGER_COMPONENTS.slice(0, 1))).toMatchObject({
      dealsCreatedThisMonth: { state: "unavailable", reason: "forbidden" },
    });
  });

  it("draws every component of the classic and of a person's own page", async () => {
    const results = {
      ...(await runHomeComponents(admin, CLASSIC_COMPONENTS)),
      ...(await runHomeComponents(admin, OWN_COMPONENTS)),
    };
    for (const { id } of [...CLASSIC_COMPONENTS, ...OWN_COMPONENTS]) {
      const result = results[id];
      expect(result?.state, `${id}: ${JSON.stringify(result)}`).toMatch(
        /^(activities|records|dashboard)$/,
      );
      if (result?.state === "dashboard" && result.result.state === "unavailable")
        throw new Error(`${id}: ${result.result.reason}`);
    }
    // Only one's own records are counted there.
    expect(results.myLeads).toMatchObject({ result: { amount: 1 } });
  });

  const rows = (result: HomeResult | undefined) =>
    result?.state === "records" ? result.table.rowCount : result;
  const columns = (result: HomeResult | undefined) =>
    result?.state === "records" ? result.table.columns.map(({ field }) => field?.apiName) : [];

  it("counts and lists the records of whoever looks", async () => {
    const all = await runHomeComponents(admin, [leads, kpi, report]);
    expect(rows(all.l)).toBe(2);
    expect(columns(all.l)).toContain("Email");
    expect(all.k).toMatchObject({ state: "dashboard", result: { state: "ready" } });
    const own = await runHomeComponents(limited, [leads, kpi]);
    expect(rows(own.l)).toBe(1);
    expect(columns(own.l)).not.toContain("Email");
    const count = (result: HomeResult | undefined) =>
      result?.state === "dashboard" && result.result.state === "ready" ? result.result.count : null;
    expect([count(all.k), count(own.k)]).toEqual([2, 1]);
  });

  it("shows the report that took the place of a removed ready-made one", async () => {
    const old: HomeComponent = { ...place, id: "o", kind: "report", reportId: "sample-report-1" };
    expect((await runHomeComponents(admin, [old])).o).toMatchObject({
      state: "report",
      table: { name: "Email and Activities Analytics Report", systemReport: true },
    });
  });

  it("says nothing about what the person may not open", async () => {
    const results = await runHomeComponents(closed, [leads, kpi, report]);
    for (const id of ["l", "k", "r"])
      expect(results[id], id).toEqual({ state: "unavailable", reason: "forbidden" });
    const choices = await homeChoices(closed);
    expect(choices.modules.map(({ apiName }) => apiName)).not.toContain("Leads");
    expect([choices.dashboards, choices.reports]).toEqual([[], []]);
  });

  it("shares a home design without giving its readers access to its view, report or dashboard", async () => {
    const canvas = getCanvas();
    const query = await createQuery(admin, {
      name: "Lead names",
      apiName: "Lead_Names",
      text: "select Last_Name from Leads",
    });
    const queryCard: HomeComponent = { ...place, id: "q", kind: "query", queryId: query.id };
    const id = await canvas.create(admin, {
      place: { kind: "home", module: "Home", layoutId: null, listStyle: null },
      name: "Shared design",
      definition: build(
        { gap: 8, maxWidth: null },
        [leads, kpi, report, queryCard].map((component) => ({ type: "homeComponent", component })),
      ),
    });
    const shared = await canvas.shareHome(admin, id, 1, {
      name: "Shared design",
      description: "",
      subjects: [{ kind: "user", id: closed.userId }],
    });
    const enabled = await canvas.setEnabled(admin, id, true, shared.revision);
    await getHomePages().choose(closed, id);
    const home = await getHomePages().personal(closed);
    expect(home.current.id).toBe(id);
    expect(home.current.canvas).toBeDefined();
    const results = await runHomeComponents(closed, home.current.components, { designId: id });
    expect(Object.keys(results)).toHaveLength(4);
    expect(Object.values(results)).toEqual(
      home.current.components.map(() => ({
        state: "unavailable",
        reason: "forbidden",
      })),
    );
    await expect(getHomePages().choose(limited, id)).rejects.toThrow("not found");
    await canvas.setEnabled(admin, id, false, enabled.revision);
    expect((await getHomePages().personal(closed)).pages.some((page) => page.id === id)).toBe(
      false,
    );
  });

  it("hides another person's private view, and other organizations' things", async () => {
    const view: HomeComponent = { ...leads, viewId: privateView };
    expect((await runHomeComponents(admin, [view])).l?.state).toBe("records");
    const missing = { state: "unavailable", reason: "missing" };
    expect((await runHomeComponents(limited, [view])).l).toEqual(missing);
    const stranger = (await createTestOrganization()).ctx;
    expect((await runHomeComponents(stranger, [view])).l).toEqual(missing);
    const offered = (await homeChoices(limited)).modules.find(({ apiName }) => apiName === "Leads");
    expect(offered?.views.some(({ id }) => id === privateView)).toBe(false);
  });

  it("keeps the other components when one is broken, and shows open activities", async () => {
    const day = zonedDay(new Date(), DEFAULT_ORGANIZATION_TIME_ZONE);
    await getRecordService(limited).create("Tasks", { Subject: "Call back", Due_Date: day });
    const activities: HomeComponent = { ...place, id: "a", kind: "activities" };
    const results = await runHomeComponents(limited, [
      { ...kpi, dashboardId: "00000000-0000-4000-8000-000000000000" },
      activities,
      { ...place, id: "p", kind: "pipeline" },
      { ...place, id: "t", kind: "text", html: "x" },
    ]);
    expect(results.k).toEqual({ state: "unavailable", reason: "missing" });
    expect(results.a).toMatchObject({
      state: "activities",
      lists: [
        { id: "tasks", table: { rowCount: 1 } },
        { id: "meetings" },
        { id: "appointments" },
        { id: "calls" },
      ],
      items: [{ kind: "tasks", late: false, allDay: true }],
      cut: false,
    });
    if (results.a?.state !== "activities") throw new Error("Activities missing");
    expect(results.a.lists[0]?.table.columns.map(({ field }) => field?.apiName)).toEqual([
      "Subject",
      "Due_Date",
      "Status",
      "Priority",
      "Who_Id",
      "What_Id",
    ]);
    expect(results.p).toMatchObject({ state: "dashboard", dashboardId: null });
    expect(results.t).toBeUndefined();
  });

  it.each([
    ["Europe/Istanbul", "2026-11-10T21:30:00Z", "2026-11-11", "2026-11-10"],
    ["America/Los_Angeles", "2026-11-11T03:30:00Z", "2026-11-10", "2026-11-09"],
  ])("calls a task late by the clock of the person: %s", async (timeZone, now, today, before) => {
    const { ctx } = await addAccessTestMember(admin, {});
    const person = { ...ctx, timeZone };
    for (const Due_Date of [today, before])
      await getRecordService(person).create("Tasks", { Subject: Due_Date, Due_Date });
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
    try {
      const { a } = await runHomeComponents(person, [{ ...place, id: "a", kind: "activities" }]);
      if (a?.state !== "activities") throw new Error(JSON.stringify(a));
      expect(a.items.map(({ late }) => late)).toEqual([true, false]);
    } finally {
      vi.useRealTimers();
    }
  });

  describe("with many tasks", () => {
    const activities: HomeComponent = { ...place, id: "a", kind: "activities" };
    const tasks: HomeComponent = { ...leads, id: "t", module: "Tasks", viewId: "my-open-tasks" };
    const names = (result: HomeResult | undefined) =>
      result?.state === "records" ? result.table.rows.map(({ values }) => values[0]) : result;
    let busy: OrgContext;
    let blind: OrgContext;

    beforeAll(async () => {
      busy = (await addAccessTestMember(admin, {})).ctx;
      const standard = (await listProfiles(admin)).find(({ kind }) => kind === "standard");
      const hidden = await cloneProfile(admin, {
        sourceProfileId: standard?.id as string,
        name: "No dates",
      });
      await putFieldPermissions(admin, {
        profileId: hidden.id,
        module: "Tasks",
        fields: [{ field: "Due_Date", access: "hidden" }],
      });
      blind = (await addAccessTestMember(admin, { profile: hidden.id })).ctx;
      const service = getRecordService(busy);
      for (let index = 10; index < 22; index++)
        await service.create("Tasks", { Subject: `Late ${index}`, Due_Date: `2024-03-${index}` });
      const day = zonedDay(new Date(), DEFAULT_ORGANIZATION_TIME_ZONE);
      await getRecordService(admin).create("Tasks", {
        Subject: "Undated",
        Due_Date: day,
        Owner: blind.userId,
      });
    });

    it("lists every overdue one, the oldest first, with the chosen columns", async () => {
      const { a } = await runHomeComponents(busy, [activities], {
        activities: { period: "this-week", columns: { tasks: ["Owner", "Gone"] } },
      });
      if (a?.state !== "activities") throw new Error(JSON.stringify(a));
      expect(a.items).toHaveLength(12);
      expect(a.items.every(({ late }) => late)).toBe(true);
      const { rows, columns: shown } = a.lists[0]?.table ?? {};
      expect(rows?.[0]?.values[0]).toBe("Late 10");
      expect(shown?.map(({ field }) => field?.apiName)).toEqual([
        "Subject",
        "Due_Date",
        "Owner",
        "What_Id",
      ]);
    });

    it("leaves out the kind whose day a person may not see, and keeps the others", async () => {
      const { a } = await runHomeComponents(blind, [activities]);
      if (a?.state !== "activities") throw new Error(JSON.stringify(a));
      expect(a.lists.map(({ id }) => id)).toEqual(["meetings", "appointments", "calls"]);
    });

    it("turns the pages of a list in the chosen order", async () => {
      const read = async (page: number, field: string) =>
        (
          await runHomeComponents(busy, [tasks], {
            list: { page, sort: { field, order: "desc" } },
          })
        ).t;
      const first = await read(1, "Due_Date");
      expect(first).toMatchObject({ page: 1, table: { rowCount: 12 } });
      expect(names(first)).toHaveLength(10);
      expect(names(await read(2, "Due_Date"))).toEqual(["Late 11", "Late 10"]);
      // A page that is gone falls back to the last one, and an unknown field sorts nothing.
      expect(await read(9, "Nonsense")).toMatchObject({ page: 2 });
    });

    it("shows the columns and as many records as the person chose", async () => {
      const read = async (ctx: OrgContext, columns: string[]) => {
        const { t } = await runHomeComponents(ctx, [tasks], {
          lists: { t: { columns, perPage: 20 } },
        });
        if (t?.state !== "records") throw new Error(JSON.stringify(t));
        return { ...t, names: t.table.columns.map(({ field }) => field?.apiName) };
      };
      const all = await read(busy, ["Due_Date", "Subject", "Gone"]);
      expect(all).toMatchObject({ perPage: 20, nameField: "Subject", done: [] });
      expect(all.names).toEqual(["Due_Date", "Subject"]);
      expect(all.table.rows).toHaveLength(12);
      // A choice from before the field was hidden shows nothing of it.
      expect((await read(blind, ["Subject", "Due_Date"])).names).toEqual(["Subject"]);
      const left = await read(blind, ["Due_Date"]);
      expect(left.names).toContain("Subject");
      expect(left.names).not.toContain("Due_Date");
    });

    it("names the completed tasks without a column that says so", async () => {
      const closed: HomeComponent = { ...tasks, viewId: "my-closed-tasks" };
      const { id } = await getRecordService(busy).create("Tasks", {
        Subject: "Ready",
        Status: "Completed",
      });
      const { t } = await runHomeComponents(busy, [closed], {
        lists: { t: { columns: ["Subject"] } },
      });
      expect(t).toMatchObject({ done: [id], table: { rowCount: 1 } });
    });
  });
});
