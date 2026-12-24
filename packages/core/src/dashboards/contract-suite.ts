import { describe, expect, it } from "vitest";
import { context, otherContext, unwrap } from "../definitions/contract-suite";
import { createDashboardPort, type DashboardDependencies } from "./service";
import type { DashboardComponent, DashboardInput } from "./types";

export const chart: DashboardComponent = {
  id: "chart",
  type: "column",
  title: "Leads by source",
  reportId: null,
  module: "Leads",
  criteria: null,
  measure: { function: "count" },
  dateField: "Created_Time",
  grouping: { field: "Lead_Source", direction: "asc" },
  order: "value_desc",
  limit: 5,
  period: "this_month",
  compare: false,
  target: null,
  rows: [],
  width: 6,
  height: 3,
};
export const dashboardInput: DashboardInput = {
  name: "Sales",
  description: "",
  folder: "Team",
  access: "private",
  sharedUsers: [],
  sharedRoles: [],
  period: { from: "2026-01-01", to: "2026-03-31" },
  components: [chart],
};
const owner = { ...context, userId: "owner", role: "member" as const };
const viewer = { ...context, userId: "viewer", role: "member" as const };
const failure = (code: string) => ({ ok: false, error: { code } });

export function dashboardContract(
  label: string,
  setup: () => Promise<Pick<DashboardDependencies, "repository" | "customization">>,
) {
  const create = async (roles: Record<string, string> = {}, managers = ["owner", "viewer"]) =>
    createDashboardPort({
      ...(await setup()),
      canManage: async (ctx) => managers.includes(ctx.userId),
      roleOf: async (ctx) => roles[ctx.userId] ?? null,
    });

  describe(label, () => {
    it("stores, retries, changes and deletes a dashboard inside its organization", async () => {
      const port = await create();
      const options = { idempotencyKey: "one" };
      const row = unwrap(await port.create(owner, dashboardInput, options));
      expect(row).toMatchObject({ ...dashboardInput, revision: 1, createdBy: "owner" });
      expect(unwrap(await port.create(owner, dashboardInput, options))).toEqual(row);
      expect(unwrap(await port.get(owner, row.id))).toEqual(row);
      expect(await port.get(otherContext, row.id)).toEqual(failure("not_found"));
      expect(unwrap(await port.list(otherContext))).toEqual([]);

      const input = { ...dashboardInput, id: row.id, name: "Renamed", period: null };
      const changed = unwrap(await port.update(owner, input, { expectedRevision: 1 }));
      expect(changed).toMatchObject({ name: "Renamed", period: null, revision: 2 });
      expect(await port.update(owner, input, { expectedRevision: 1 })).toEqual(failure("conflict"));

      expect(unwrap(await port.remove(owner, row.id))).toBeNull();
      expect(await port.get(owner, row.id)).toEqual(failure("not_found"));
      expect(await port.remove(owner, row.id)).toEqual(failure("not_found"));
      // The name is free again.
      unwrap(
        await port.create(owner, { ...dashboardInput, name: "RENAMED" }, { idempotencyKey: "two" }),
      );
    });

    it("keeps names unique per owner only", async () => {
      const port = await create();
      unwrap(await port.create(owner, dashboardInput, { idempotencyKey: "a" }));
      expect(
        await port.create(owner, { ...dashboardInput, name: "SALES" }, { idempotencyKey: "b" }),
      ).toEqual(failure("conflict"));
      unwrap(await port.create(viewer, dashboardInput, { idempotencyKey: "c" }));
    });

    it("shows a dashboard only to the people it is shared with", async () => {
      const port = await create({ viewer: "sales" });
      const row = unwrap(await port.create(owner, dashboardInput, { idempotencyKey: "a" }));
      let revision = 1;
      const share = async (patch: Partial<DashboardInput>) => {
        const input = { ...dashboardInput, ...patch, id: row.id };
        unwrap(await port.update(owner, input, { expectedRevision: revision++ }));
        return (await port.get(viewer, row.id)).ok;
      };
      expect(await port.get(viewer, row.id)).toEqual(failure("not_found"));
      expect(unwrap(await port.list(viewer))).toEqual([]);
      expect(await share({ access: "selected", sharedUsers: ["somebody"] })).toBe(false);
      expect(await share({ access: "selected", sharedUsers: ["viewer"] })).toBe(true);
      expect(await share({ access: "selected", sharedRoles: ["support"] })).toBe(false);
      expect(await share({ access: "selected", sharedRoles: ["sales"] })).toBe(true);
      expect(await share({ access: "everyone" })).toBe(true);
      // Seeing is not changing.
      const input = { ...dashboardInput, id: row.id };
      expect(await port.update(viewer, input, { expectedRevision: revision })).toEqual(
        failure("forbidden"),
      );
      expect(await port.remove(viewer, row.id)).toEqual(failure("forbidden"));
      // Lists that do not apply are dropped, so sharing again starts empty.
      expect(await share({ access: "private", sharedUsers: ["viewer"] })).toBe(false);
      expect(unwrap(await port.get(owner, row.id)).sharedUsers).toEqual([]);
      expect(unwrap(await port.get(context, row.id)).id).toBe(row.id);
    });

    it("needs the permission to manage dashboards for every change", async () => {
      const port = await create({}, []);
      expect(await port.create(owner, dashboardInput, { idempotencyKey: "a" })).toEqual(
        failure("forbidden"),
      );
      const row = unwrap(await port.create(context, dashboardInput, { idempotencyKey: "a" }));
      expect(await port.remove(owner, row.id)).toEqual(failure("forbidden"));
    });

    it("lets whoever manages dashboards change the ready-made one, for everybody", async () => {
      const id = "org-overview";
      const input = { ...dashboardInput, access: "everyone" as const, period: null };
      const port = createDashboardPort({
        ...(await setup()),
        canManage: async (ctx) => ctx.userId === "owner",
        roleOf: async () => null,
        readyMade: [
          { id, input },
          { id: "second", input },
        ],
      });
      expect(unwrap(await port.get(viewer, id))).toMatchObject({ ...input, id, revision: 0 });
      const own = await port.create(owner, input, { idempotencyKey: "own" });
      expect(unwrap(own).name).toBe(input.name);
      expect(await port.create(owner, input, { idempotencyKey: "ready:other" })).toEqual(
        failure("validation"),
      );

      const patch = { ...input, id, access: "private" as const, components: [] };
      const change = (ctx: typeof owner, expectedRevision: number) =>
        port.update(ctx, patch, { expectedRevision });
      expect(await change(viewer, 0)).toEqual(failure("forbidden"));
      const changed = unwrap(await change(owner, 0));
      expect(changed).toMatchObject({ id, access: "everyone", components: [], createdBy: "" });
      expect(await change(owner, 0)).toEqual(failure("conflict"));
      expect(unwrap(await port.get(viewer, id))).toEqual(changed);
      expect(unwrap(await port.list(viewer)).map((row) => row.id)).toEqual([
        id,
        "second",
        unwrap(own).id,
      ]);
      expect(unwrap(await port.get(viewer, "second")).revision).toBe(0);
      // Another organization still has it as it came.
      expect(unwrap(await port.get(otherContext, id)).revision).toBe(0);

      unwrap(await change(owner, changed.revision));
      unwrap(await port.remove(owner, id));
      expect(await port.get(viewer, id)).toEqual(failure("not_found"));
      expect(await port.remove(owner, id)).toEqual(failure("not_found"));
      expect(unwrap(await port.list(viewer)).map((row) => row.id)).toEqual([
        "second",
        unwrap(own).id,
      ]);
      unwrap(await port.remove({ ...otherContext, role: "admin" }, id));
      expect(await port.get(otherContext, id)).toEqual(failure("not_found"));
    });

    it("takes deleted dashboards and components back, for whoever may change them", async () => {
      const id = "org-overview";
      const input = { ...dashboardInput, access: "everyone" as const, period: null };
      const port = createDashboardPort({
        ...(await setup()),
        canManage: async (ctx) => ctx.userId !== "nobody",
        roleOf: async () => null,
        readyMade: [{ id, input }],
      });
      const trash = async (ctx: typeof context) => {
        const { dashboards, components } = unwrap(await port.trash(ctx));
        return [
          dashboards.map((item) => item.dashboard.id),
          components.map((item) => [item.dashboardId, item.component.title]),
        ];
      };
      const nobody = { ...owner, userId: "nobody" };
      expect(await port.trash(nobody)).toEqual(failure("forbidden"));
      const row = unwrap(await port.create(owner, input, { idempotencyKey: "a" }));
      const second = { ...chart, id: "second", title: "Second" };
      const changed = async (components: DashboardComponent[], moved?: string) => {
        const { revision } = unwrap(await port.get(owner, row.id));
        const options = { expectedRevision: revision, ...(moved ? { moved } : {}) };
        unwrap(await port.update(owner, { ...input, id: row.id, components }, options));
      };
      await changed([chart, second]);
      await changed([second]);
      expect(await trash(owner)).toEqual([[], [[row.id, chart.title]]]);
      // What went to another dashboard is not deleted.
      await changed([], second.id);
      expect((await trash(owner))[1]).toHaveLength(1);
      expect(await trash(viewer)).toEqual([[], []]);
      const [part] = unwrap(await port.trash(owner)).components;
      expect(part?.deletedBy).toBe("owner");
      expect(await port.restoreComponent(viewer, part?.id ?? "")).toEqual(failure("not_found"));
      unwrap(await port.restoreComponent(owner, part?.id ?? ""));
      expect(unwrap(await port.get(owner, row.id)).components).toEqual([chart]);
      expect(await port.restoreComponent(owner, part?.id ?? "")).toEqual(failure("not_found"));
      await changed([]);
      const [again] = unwrap(await port.trash(owner)).components;
      unwrap(await port.purgeComponent(owner, again?.id ?? ""));
      expect(await trash(owner)).toEqual([[], []]);

      unwrap(await port.remove(owner, row.id));
      expect((await trash(owner))[0]).toEqual([row.id]);
      expect((await trash(context))[0]).toEqual([row.id]);
      expect((await trash(viewer))[0]).toEqual([]);
      expect(await port.restore(viewer, row.id)).toEqual(failure("not_found"));
      expect(await port.restore(nobody, row.id)).toEqual(failure("forbidden"));
      // Its name may be taken by now.
      const taken = unwrap(await port.create(owner, input, { idempotencyKey: "b" }));
      expect(await port.restore(owner, row.id)).toEqual(failure("conflict"));
      unwrap(await port.remove(owner, taken.id));
      unwrap(await port.restore(owner, row.id));
      expect(unwrap(await port.get(owner, row.id)).name).toBe(input.name);
      unwrap(await port.purge(owner, taken.id));
      expect(await port.purge(owner, taken.id)).toEqual(failure("not_found"));
      expect(await port.purge(owner, row.id)).toEqual(failure("not_found"));

      // The ready-made one too, but once it is gone for good it does not come back by itself.
      unwrap(await port.remove(owner, id));
      expect((await trash(viewer))[0]).toEqual([id]);
      unwrap(await port.restore(viewer, id));
      expect((await port.get(viewer, id)).ok).toBe(true);
      unwrap(await port.remove(owner, id));
      expect(unwrap(await port.trash(otherContext)).dashboards).toEqual([]);
    });

    it("remembers when somebody opened a dashboard and which components they marked", async () => {
      const port = await create();
      const row = unwrap(await port.create(owner, dashboardInput, { idempotencyKey: "seen" }));
      unwrap(await port.setViewed(owner, row.id));
      unwrap(await port.setFavoriteComponent(owner, row.id, chart.id, true));
      expect(await port.setFavoriteComponent(owner, row.id, "gone", true)).toEqual(
        failure("not_found"),
      );
      const [state] = unwrap(await port.states(owner));
      expect(state?.favoriteComponents).toEqual([chart.id]);
      expect(Date.now() - Date.parse(state?.viewedAt ?? "")).toBeLessThan(60_000);
      unwrap(await port.setFavoriteComponent(owner, row.id, chart.id, false));
      expect(unwrap(await port.states(owner))[0]?.favoriteComponents ?? []).toEqual([]);
      expect(unwrap(await port.states(viewer))).toEqual([]);
    });

    it("accepts a conversion only where its lookups lead", async () => {
      const port = await create();
      const base: DashboardComponent = {
        ...chart,
        type: "conversion",
        conversion: {
          first: "Created",
          stages: [
            {
              name: "Contacts",
              path: [{ module: "Contacts", field: "Converted_Contact", direction: "to" }],
              criteria: null,
            },
            {
              name: "Won",
              path: [
                { module: "Contacts", field: "Converted_Contact", direction: "to" },
                { module: "Deals", field: "Contact_Name", direction: "from" },
              ],
              criteria: { field: "Stage", comparator: "equal", value: "Closed Won" },
            },
          ],
        },
      };
      expect(unwrap(await port.validateComponents(owner, [base]))).toEqual([base]);
      const bare = { ...base, grouping: null, id: "bare" };
      expect(unwrap(await port.validateComponents(owner, [bare]))).toEqual([bare]);
      const with1 = (stage: object) => ({
        ...base,
        conversion: {
          first: "Created",
          stages: [{ name: "x", path: [], criteria: null, ...stage }],
        },
      });
      const wrong = [
        with1({}),
        with1({ path: [{ module: "Contacts", field: "Lead_Source", direction: "to" }] }),
        with1({ path: [{ module: "Deals", field: "Contact_Name", direction: "from" }] }),
        with1({
          path: [{ module: "Contacts", field: "Converted_Contact", direction: "to" }],
          criteria: { field: "Company", comparator: "equal", value: "x" },
        }),
        { ...base, measure: { function: "sum", field: "Annual_Revenue" } },
        { ...chart, conversion: base.conversion },
      ];
      for (const item of wrong)
        expect(await port.validateComponents(owner, [item])).toEqual(failure("validation"));
    });

    it("groups by a joined module as reports do", async () => {
      const port = await create();
      const joined: DashboardComponent = {
        ...chart,
        related: [{ type: "child", module: "Campaign_Members", link: "Lead", include: "all" }],
        grouping: { field: "Campaign_Members<Lead.Campaign", direction: "asc" },
      };
      expect(unwrap(await port.validateComponents(owner, [joined]))).toEqual([joined]);
      const { related: _, ...alone } = joined;
      expect(await port.validateComponents(owner, [alone])).toEqual(failure("validation"));
    });

    it("remembers favourites and one default dashboard per person", async () => {
      const port = await create();
      unwrap(await port.setFavorite(owner, "org-overview", true));
      unwrap(await port.setDefault(owner, "org-overview", true));
      unwrap(await port.setDefault(owner, "other", true));
      const states = unwrap(await port.states(owner));
      expect(states).toHaveLength(2);
      expect(states).toContainEqual({
        dashboardId: "org-overview",
        favorite: true,
        isDefault: false,
      });
      expect(states).toContainEqual({ dashboardId: "other", favorite: false, isDefault: true });
      expect(unwrap(await port.states(viewer))).toEqual([]);
      expect(unwrap(await port.states({ ...owner, orgId: otherContext.orgId }))).toEqual([]);
      unwrap(await port.setDefault(owner, "other", false));
      expect(unwrap(await port.states(owner)).some((state) => state.isDefault)).toBe(false);
    });

    it("keeps what a dashboard can be narrowed by, and for each person what it is narrowed by", async () => {
      const port = await create();
      const filter = { module: "Leads", fields: ["Lead_Source", "Owner"] };
      const row = unwrap(
        await port.create(
          owner,
          { ...dashboardInput, access: "everyone", filter },
          { idempotencyKey: "filter" },
        ),
      );
      expect(row.filter).toEqual(filter);
      const web = { field: "Lead_Source", comparator: "equal", value: "Partner" } as const;
      unwrap(await port.setFilter(viewer, row.id, web));
      expect(unwrap(await port.states(viewer))).toEqual([
        { dashboardId: row.id, favorite: false, isDefault: false, filter: web },
      ]);
      expect(unwrap(await port.states(owner))).toEqual([]);
      // Only what the author offers can be asked, and nothing of a dashboard one may not open.
      const company = { field: "Company", comparator: "equal", value: "x" };
      expect(await port.setFilter(viewer, row.id, company)).toEqual(failure("validation"));
      expect(await port.setFilter(viewer, row.id, { group: [] })).toEqual(failure("validation"));
      expect(await port.setFilter(otherContext, row.id, web)).toEqual(failure("not_found"));
      unwrap(await port.setFavorite(viewer, row.id, true));
      unwrap(await port.setFilter(viewer, row.id, null));
      expect(unwrap(await port.states(viewer))).toEqual([
        { dashboardId: row.id, favorite: true, isDefault: false },
      ]);

      const { filter: _, ...plain } = { ...dashboardInput, access: "everyone" as const, filter };
      const change = (value: DashboardInput["filter"]) =>
        port.update(
          owner,
          { ...plain, ...(value ? { filter: value } : {}), id: row.id },
          { expectedRevision: 1 },
        );
      for (const wrong of [
        { module: "Leads", fields: [] },
        { module: "Leads", fields: ["Company"] },
        { module: "Leads", fields: ["Missing"] },
        { module: "Unknown", fields: ["Owner"] },
        { module: null, fields: ["Lead_Source"] },
      ])
        expect((await change(wrong)).ok).toBe(false);
      expect(unwrap(await change(undefined)).filter).toBeUndefined();
      expect(await port.setFilter(viewer, row.id, web)).toEqual(failure("validation"));
      const shared = { module: null, fields: ["Created_Time", "Owner"] };
      const mine = { field: "Owner", comparator: "equal", value: "viewer" } as const;
      expect(unwrap(await port.validateFilter(viewer, shared, mine))).toEqual(mine);
      expect(await port.validateFilter(viewer, shared, web)).toEqual(failure("validation"));
    });

    it("refuses components that cannot be computed", async () => {
      const port = await create();
      const refused: Partial<DashboardComponent>[] = [
        { module: "Unknown" },
        { grouping: null },
        { grouping: { field: "Missing", direction: "asc" } },
        { grouping: { field: "Created_Time", direction: "asc" } },
        { measure: { function: "sum", field: "Company" } },
        { dateField: "Company" },
        { criteria: { field: "Missing", comparator: "equal", value: "x" } },
        { type: "kpi" },
        { type: "monitor", grouping: null },
        { limit: 0 },
        { width: 13 },
        { title: " " },
        { period: { from: "2026-02-01", to: "2026-01-01" } },
        { target: -1 },
      ];
      const byMonth = { field: "Created_Time", direction: "asc", unit: "month" } as const;
      const count = { function: "count" } as const;
      const bySource = { field: "Lead_Source", direction: "asc" } as const;
      refused.push(
        { type: "cohort" },
        { type: "cohort", grouping: byMonth, breakdown: byMonth },
        { type: "cohort", breakdown: { ...bySource, field: "Missing" } },
        { type: "pie", breakdown: byMonth },
        { type: "heatmap" },
        { type: "quadrant" },
        { type: "quadrant", second: { function: "sum", field: "Company" } },
        { second: count },
        { type: "anomaly", grouping: bySource },
        { type: "anomaly", grouping: byMonth, dateField: "Modified_Time" },
      );
      for (const patch of refused)
        expect(await port.validateComponents(owner, [{ ...chart, ...patch }])).toEqual(
          failure("validation"),
        );
      const kinds: DashboardComponent[] = [
        { ...chart, id: "k1", type: "cohort", grouping: byMonth, breakdown: bySource },
        { ...chart, id: "k4", type: "heatmap", breakdown: byMonth },
        { ...chart, id: "k5", breakdown: byMonth },
        { ...chart, id: "k2", type: "quadrant", second: count },
        { ...chart, id: "k3", type: "anomaly", grouping: byMonth, dateField: "Created_Time" },
      ];
      expect(unwrap(await port.validateComponents(owner, kinds))).toEqual(kinds);
      expect(await port.validateComponents(owner, [chart, chart])).toEqual(failure("validation"));
      const filtered = {
        ...chart,
        criteria: { field: "Company", comparator: "contains", value: "a" },
      };
      expect(
        unwrap(await port.validateComponents(owner, [chart, { ...filtered, id: "b" }])),
      ).toEqual([chart, { ...filtered, id: "b" }]);
    });

    it("accepts the options of every kind and refuses those of another", async () => {
      const port = await create();
      const count = { function: "count" } as const;
      const revenue = { function: "sum", field: "Annual_Revenue" } as const;
      const byMonth = { field: "Created_Time", direction: "asc", unit: "month" } as const;
      const bySource = { field: "Lead_Source", direction: "asc" } as const;
      const elapsed = {
        from: "Created_Time",
        to: "Modified_Time",
        unit: "day",
        first: 1,
        last: 10,
      } as const;
      const quarters = [1, 2, 3];
      const line = {
        title: "Leads",
        module: "Leads",
        criteria: null,
        measure: count,
        dateField: "Created_Time",
      };
      const statuses = { field: "Lead_Status", won: ["Contacted"], lost: ["Junk Lead"], days: 1 };
      const zone: DashboardComponent = { ...chart, id: "zone", type: "zone", second: revenue };
      const cohort: DashboardComponent = {
        ...chart,
        id: "cohort",
        type: "cohort",
        grouping: byMonth,
        elapsed,
      };
      const anomaly: DashboardComponent = {
        ...chart,
        id: "anomaly",
        type: "anomaly",
        grouping: byMonth,
      };
      const comparator: DashboardComponent = {
        ...chart,
        id: "comparator",
        type: "comparator",
        grouping: null,
        rows: [line],
        comparison: { by: "users", values: ["a", "b"] },
      };
      const stage: DashboardComponent = {
        ...chart,
        id: "stage",
        type: "stage",
        grouping: null,
        stages: statuses,
      };
      const condition = { field: "Company", comparator: "contains", value: "a" } as const;
      const accepted: DashboardComponent[] = [
        {
          ...zone,
          style: "advanced",
          size: count,
          borders: { x: quarters, y: quarters },
          lessIsBetter: ["x"],
          short: { unit: "K", decimals: 1, measures: [0, 1] },
        },
        {
          ...cohort,
          against: { measure: count, criteria: condition },
          metrics: [line].map(({ measure, criteria }) => ({ measure, criteria })),
        },
        {
          ...anomaly,
          lessIsBetter: ["y"],
          ratio: { module: "Deals", criteria: null, measure: count, dateField: "Created_Time" },
        },
        { ...anomaly, id: "split", split: bySource, period: "last_365_days" },
        comparator,
        {
          ...comparator,
          id: "years",
          comparison: { by: "time", unit: "year", values: ["2025-01-01", "2026-01-01"] },
        },
        stage,
        {
          ...chart,
          id: "filter",
          filter: {
            fields: ["Lead_Source"],
            criteria: { field: "Lead_Source", comparator: "equal", value: "Partner" },
          },
        },
      ];
      expect(unwrap(await port.validateComponents(owner, accepted))).toEqual(accepted);
      const refused: DashboardComponent[] = [
        { ...chart, borders: { x: [1], y: [1] } },
        { ...zone, borders: { x: [1], y: [1] } },
        { ...zone, borders: { x: [3, 2, 1], y: quarters } },
        { ...zone, categories: [{ name: "A", from: 0, to: 1 }] },
        { ...cohort, elapsed: { ...elapsed, to: "Created_Time" } },
        { ...cohort, elapsed: { ...elapsed, to: "Company" } },
        { ...cohort, elapsed: { ...elapsed, last: 11 } },
        { ...cohort, against: { measure: { function: "sum", field: "Company" }, criteria: null } },
        {
          ...anomaly,
          measure: { ...revenue, function: "average" },
          ratio: { module: "Deals", criteria: null, measure: count, dateField: "Created_Time" },
        },
        { ...comparator, comparison: { by: "users", values: ["a"] } },
        {
          ...comparator,
          comparison: { by: "picklist", field: "Lead_Source", values: ["Nowhere", "Partner"] },
        },
        { ...stage, stages: { ...statuses, won: [], lost: [] } },
        { ...stage, stages: { ...statuses, days: 0 } },
        { ...stage, stages: { ...statuses, field: "Company" } },
        { ...chart, filter: { fields: ["Company"], criteria: null } },
        { ...chart, filter: { fields: ["Lead_Source"], criteria: condition } },
        { ...chart, style: "advanced" },
      ];
      for (const item of refused)
        expect(await port.validateComponents(owner, [item])).toEqual(failure("validation"));
    });

    it("limits new conditions and components, but keeps those already stored", async () => {
      const { repository, customization } = await setup();
      const port = createDashboardPort({
        repository,
        customization,
        canManage: async () => true,
        roleOf: async () => null,
      });
      const conditions = (total: number) => ({
        groupOperator: "and" as const,
        group: Array.from({ length: total }, (_, index) => ({
          field: "Company",
          comparator: "not_equal" as const,
          value: `Company ${index}`,
        })),
      });
      const long = { ...chart, criteria: conditions(11) };
      const ten = { ...chart, criteria: conditions(10) };
      expect((await port.validateComponents(owner, [ten])).ok).toBe(true);
      expect(await port.validateComponents(owner, [long])).toEqual(failure("validation"));
      const many = Array.from({ length: 21 }, (_, index) => ({ ...chart, id: `c${index}` }));
      expect((await port.validateComponents(owner, many.slice(1))).ok).toBe(true);
      expect(await port.validateComponents(owner, many)).toEqual(failure("validation"));
      // Stored before the limit: it stays, also when something around or in it changes.
      const row = await repository.create(owner, { ...dashboardInput, components: [long] }, "old");
      const input = { ...dashboardInput, id: row.id, name: "New name" };
      const saved = unwrap(
        await port.update(
          owner,
          { ...input, components: [{ ...long, width: 8 }] },
          { expectedRevision: row.revision },
        ),
      );
      expect(saved.components[0]?.width).toBe(8);
    });
  });
}
