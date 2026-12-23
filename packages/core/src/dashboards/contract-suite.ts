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
        { breakdown: byMonth },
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
  });
}
