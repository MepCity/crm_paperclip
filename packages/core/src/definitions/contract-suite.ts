import { describe, expect, it } from "vitest";
import type { OrgContext } from "../tenancy/types";
import { createDefinitionPorts } from "./service";
import type { DefinitionDependencies, DefinitionResult, ReportChart, ReportInput } from "./types";

export const context: OrgContext = {
  orgId: "00000000-0000-7000-8000-000000000001",
  orgSlug: "synthetic",
  orgName: "Synthetic",
  userId: "synthetic-admin",
  role: "admin",
};
export const otherContext = { ...context, orgId: "00000000-0000-7000-8000-000000000002" };
export function unwrap<T>(result: DefinitionResult<T>): T {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}
export const reportInput: ReportInput = {
  name: "Synthetic report",
  description: "Configuration only",
  module: "Leads",
  columns: ["Last_Name"],
  criteria: null,
  grouping: [],
  aggregates: [],
  sort: null,
  folder: "",
};
export function definitionContract(label: string, setup: () => Promise<DefinitionDependencies>) {
  describe(label, () => {
    it("creates, retries and reads the same tenant rows for all three families", async () => {
      const ports = createDefinitionPorts(await setup());
      const r = unwrap(
        await ports.reports.create(context, reportInput, { idempotencyKey: "report" }),
      );
      expect(
        unwrap(await ports.reports.create(context, reportInput, { idempotencyKey: "report" })),
      ).toEqual(r);
      expect(unwrap(await ports.reports.get(context, r.id))).toEqual(r);
      expect(unwrap(await ports.reports.list(context))).toContainEqual(r);
      const a = unwrap(
        await ports.automation.createAssignmentShell(context, reportInputAsShell(), {
          idempotencyKey: "assignment",
        }),
      );
      expect(a).toMatchObject({ enabled: false, entries: [], fallback: null, revision: "1" });
      expect(
        unwrap(
          await ports.automation.createAssignmentShell(context, reportInputAsShell(), {
            idempotencyKey: "assignment",
          }),
        ),
      ).toEqual(a);
      expect(await ports.automation.get(context, { kind: "assignment", id: a.id })).toEqual({
        ok: true,
        value: a,
      });
      expect(await ports.automation.list(context, { kind: "assignment", limit: 10 })).toMatchObject(
        { ok: true, value: { items: [a] } },
      );
      const input = { displayName: "Synthetic sender", address: "SENDER@EXAMPLE.TEST" };
      const mail = unwrap(
        await ports.organizationAddresses.add(context, input, { idempotencyKey: "address" }),
      );
      expect(mail).toMatchObject({ address: "sender@example.test", status: "unverified" });
      expect(
        unwrap(
          await ports.organizationAddresses.add(context, input, { idempotencyKey: "address" }),
        ),
      ).toEqual(mail);
      expect(unwrap(await ports.organizationAddresses.list(context))).toContainEqual(mail);
      for (const c of [otherContext]) {
        expect(await ports.reports.get(c, r.id)).toEqual({
          ok: false,
          error: { code: "not_found" },
        });
        expect(
          await ports.reports.update(c, { ...reportInput, id: r.id }, { expectedRevision: 1 }),
        ).toEqual({ ok: false, error: { code: "not_found" } });
        expect(await ports.automation.get(c, { kind: "assignment", id: a.id })).toEqual({
          ok: false,
          error: { code: "not_found" },
        });
        expect(unwrap(await ports.organizationAddresses.list(c))).toEqual([]);
        expect(
          unwrap(await ports.reports.create(c, reportInput, { idempotencyKey: "report" })).id,
        ).not.toBe(r.id);
      }
    });
    it("enforces tenant-scoped names, address normalization and revision CAS", async () => {
      const p = createDefinitionPorts(await setup());
      const input = { ...reportInput, name: "Unique report" };
      const r = unwrap(await p.reports.create(context, input, { idempotencyKey: "unique-r" }));
      expect(
        await p.reports.create(
          context,
          { ...input, name: input.name.toUpperCase() },
          { idempotencyKey: "duplicate-r" },
        ),
      ).toEqual({ ok: false, error: { code: "conflict" } });
      const next = unwrap(
        await p.reports.update(
          context,
          { ...input, id: r.id, name: "Renamed" },
          { expectedRevision: 1 },
        ),
      );
      expect(next).toMatchObject({
        revision: 2,
        createdBy: context.userId,
        updatedBy: context.userId,
      });
      expect(
        await p.reports.update(context, { ...input, id: r.id }, { expectedRevision: 1 }),
      ).toEqual({ ok: false, error: { code: "conflict" } });
      const assignment = { ...reportInputAsShell(), name: "Unique assignment" };
      unwrap(
        await p.automation.createAssignmentShell(context, assignment, {
          idempotencyKey: "unique-a",
        }),
      );
      expect(
        await p.automation.createAssignmentShell(
          context,
          { ...assignment, name: assignment.name.toUpperCase() },
          { idempotencyKey: "duplicate-a" },
        ),
      ).toEqual({ ok: false, error: { code: "conflict" } });
      unwrap(
        await p.organizationAddresses.add(
          context,
          { displayName: "Unique", address: "UNIQUE@example.test" },
          { idempotencyKey: "unique-mail" },
        ),
      );
      expect(
        await p.organizationAddresses.add(
          context,
          { displayName: "Duplicate", address: "unique@example.test" },
          { idempotencyKey: "duplicate-mail" },
        ),
      ).toEqual({ ok: false, error: { code: "conflict" } });
    });
    it("returns the original create after metadata changes and rejects unauthorized retries", async () => {
      const deps = await setup();
      const p = createDefinitionPorts(deps);
      const original = unwrap(
        await p.reports.create(context, reportInput, { idempotencyKey: "retry" }),
      );
      const unavailable = createDefinitionPorts({
        ...deps,
        customization: {
          readEffective: async () => {
            throw new Error("metadata unavailable");
          },
        },
      });
      expect(
        unwrap(await unavailable.reports.create(context, reportInput, { idempotencyKey: "retry" })),
      ).toEqual(original);
      expect(
        await unavailable.reports.create({ ...context, role: "member" }, reportInput, {
          idempotencyKey: "retry",
        }),
      ).toEqual({ ok: false, error: { code: "forbidden" } });
    });
    it("paginates assignments with an actor, module and tenant scoped cursor", async () => {
      const p = createDefinitionPorts(await setup());
      for (let i = 0; i < 3; i++)
        unwrap(
          await p.automation.createAssignmentShell(
            context,
            { module: "Leads", name: `Paged ${i}`, description: "" },
            { idempotencyKey: `page-${i}` },
          ),
        );
      const first = await p.automation.list(context, {
        kind: "assignment",
        module: "Leads",
        limit: 2,
      });
      if (!first.ok || !first.value.nextCursor) throw new Error("Missing next cursor");
      const second = await p.automation.list(context, {
        kind: "assignment",
        module: "Leads",
        limit: 2,
        cursor: first.value.nextCursor,
      });
      expect(second).toMatchObject({
        ok: true,
        value: { items: expect.any(Array), nextCursor: null },
      });
      if (!second.ok) throw new Error("Missing second page");
      expect([...first.value.items, ...second.value.items]).toHaveLength(3);
      expect(new Set([...first.value.items, ...second.value.items].map((r) => r.id)).size).toBe(3);
      for (const ctx of [otherContext, { ...context, userId: "other-user" }])
        expect(
          await p.automation.list(ctx, {
            kind: "assignment",
            module: "Leads",
            limit: 2,
            cursor: first.value.nextCursor,
          }),
        ).toEqual({ ok: false, error: { code: "invalid_query" } });
      expect(
        await p.automation.list(context, {
          kind: "assignment",
          module: "Contacts",
          limit: 2,
          cursor: first.value.nextCursor,
        }),
      ).toEqual({ ok: false, error: { code: "invalid_query" } });
    });
    it("denies members and only permits the report-manage capability for reports", async () => {
      const deps = await setup();
      const p = createDefinitionPorts(deps);
      const member = { ...context, role: "member" as const };
      expect(await p.reports.create(member, reportInput, { idempotencyKey: "denied" })).toEqual({
        ok: false,
        error: { code: "forbidden" },
      });
      expect(
        await p.automation.createAssignmentShell(member, reportInputAsShell(), {
          idempotencyKey: "denied",
        }),
      ).toEqual({ ok: false, error: { code: "forbidden" } });
      expect(
        await p.organizationAddresses.add(
          member,
          { displayName: "Denied", address: "deny@example.test" },
          { idempotencyKey: "denied" },
        ),
      ).toEqual({ ok: false, error: { code: "forbidden" } });
      expect(await p.organizationAddresses.list(member)).toEqual({
        ok: false,
        error: { code: "forbidden" },
      });
      const permitted = createDefinitionPorts({ ...deps, canManageReports: async () => true });
      unwrap(
        await permitted.reports.create(
          member,
          { ...reportInput, name: "Managed report" },
          { idempotencyKey: "managed" },
        ),
      );
    });
    it("stores grouping, summaries, order and folder", async () => {
      const p = createDefinitionPorts(await setup());
      const input: ReportInput = {
        ...reportInput,
        name: "Grouped",
        folder: "Sales",
        grouping: [
          { field: "Lead_Source", direction: "desc", by: "summary" },
          { field: "Created_Time", direction: "desc", unit: "month" },
        ],
        aggregates: [{ field: "Annual_Revenue", function: "average" }],
        sort: { field: "Last_Name", direction: "desc" },
      };
      const created = unwrap(await p.reports.create(context, input, { idempotencyKey: "g" }));
      expect(unwrap(await p.reports.get(context, created.id))).toMatchObject(input);
      const changed = { ...input, folder: "", grouping: [], aggregates: [], sort: null };
      unwrap(
        await p.reports.update(context, { ...changed, id: created.id }, { expectedRevision: 1 }),
      );
      expect(unwrap(await p.reports.get(context, created.id))).toMatchObject(changed);
    });
    it("stores the column groups of a matrix after its row groups", async () => {
      const p = createDefinitionPorts(await setup());
      const row = { field: "Lead_Source", direction: "asc" as const };
      const column = { field: "Lead_Status", direction: "asc" as const, axis: "column" as const };
      const time = { field: "Created_Time", direction: "asc" as const };
      const save = (grouping: ReportInput["grouping"], idempotencyKey: string) =>
        p.reports.create(
          context,
          { ...reportInput, name: idempotencyKey, grouping },
          { idempotencyKey },
        );
      const grouping = [row, { ...time, unit: "fiscal_week" as const }, column];
      const created = unwrap(await save(grouping, "matrix"));
      expect(unwrap(await p.reports.get(context, created.id)).grouping).toEqual(grouping);
      const refused = { ok: false, error: { code: "validation" } };
      expect(await save([column, row], "order")).toEqual(refused);
      expect(
        await save(
          ["Lead_Status", "Industry", "Rating"].map((field) => ({ ...column, field })),
          "many",
        ),
      ).toEqual(refused);
    });
    it("stores the related modules and lets their fields be used everywhere", async () => {
      const p = createDefinitionPorts(await setup());
      const input: ReportInput = {
        ...reportInput,
        name: "Related",
        module: "Deals",
        columns: ["Deal_Name", "Account_Name>Accounts.Industry", "Contacts<Account_Name.Email"],
        related: [
          { type: "parent", module: "Accounts", link: "Account_Name", include: "all" },
          { type: "child", module: "Quotes", link: "Deal_Name", include: "matching" },
        ],
        criteria: {
          field: "Quotes<Deal_Name.Quote_Stage",
          comparator: "equal",
          value: "Delivered",
        },
        grouping: [
          { field: "Quotes<Deal_Name.Valid_Till", direction: "asc", unit: "month" },
          { field: "Account_Name>Accounts.Industry", direction: "asc" },
        ],
        aggregates: [{ field: "Quotes<Deal_Name.Grand_Total", function: "sum" }],
        sort: { field: "Account_Name>Accounts.Account_Name", direction: "desc" },
      };
      const save = (value: ReportInput, idempotencyKey: string) =>
        p.reports.create(context, value, { idempotencyKey });
      // Contacts are not joined, so their field is unknown.
      expect(await save(input, "r0")).toEqual({ ok: false, error: { code: "validation" } });
      const valid = { ...input, columns: input.columns.slice(0, 2) };
      const created = unwrap(await save(valid, "r1"));
      expect(unwrap(await p.reports.get(context, created.id))).toMatchObject(valid);
      const { related, ...rest } = valid;
      const plain = { ...rest, criteria: null, grouping: [], aggregates: [], sort: null };
      const single = { ...plain, columns: ["Deal_Name"], id: created.id };
      unwrap(await p.reports.update(context, single, { expectedRevision: 1 }));
      expect(unwrap(await p.reports.get(context, created.id))).not.toHaveProperty("related");
      const [parent, child] = related ?? [];
      const wrong = [
        [{ ...parent, link: "Contact_Name" }],
        [{ ...parent, type: "child" }],
        [{ ...child, module: "Attachments" }],
        [{ ...child, include: "none" }],
        [parent, parent],
        ["Deal_Name", "Deal_Name__s", "Deal_Name"].map((link, index) => ({
          ...child,
          link,
          module: ["Quotes", "Invoices", "Cases"][index],
        })),
      ];
      for (const list of wrong)
        expect(await save({ ...single, name: "Wrong", related: list as never }, "r2")).toEqual({
          ok: false,
          error: { code: "validation" },
        });
    });
    it("deletes and restores a report without losing its name to it", async () => {
      const p = createDefinitionPorts(await setup());
      const input = { ...reportInput, name: "Removable" };
      const old = unwrap(await p.reports.create(context, input, { idempotencyKey: "d1" }));
      unwrap(await p.reports.remove(context, old.id));
      expect(await p.reports.get(context, old.id)).toMatchObject({ error: { code: "not_found" } });
      expect(unwrap(await p.reports.list(context)).map((row) => row.id)).not.toContain(old.id);
      expect(unwrap(await p.reports.listDeleted(context)).map((row) => row.id)).toEqual([old.id]);
      expect(unwrap(await p.reports.listDeleted(otherContext))).toEqual([]);
      const next = unwrap(await p.reports.create(context, input, { idempotencyKey: "d2" }));
      expect(await p.reports.restore(context, old.id)).toMatchObject({
        error: { code: "conflict" },
      });
      unwrap(await p.reports.remove(context, next.id));
      expect(unwrap(await p.reports.restore(context, old.id)).id).toBe(old.id);
      expect(unwrap(await p.reports.get(context, old.id)).name).toBe("Removable");
    });
    it("keeps what an administrator changed about a ready-made report", async () => {
      const p = createDefinitionPorts({ ...(await setup()), canManageReports: async () => true });
      const { reports } = p;
      const report = { id: "sample-report-1", builtIn: { ...reportInput, name: "Ready" } };
      const changed = async () =>
        unwrap(await reports.changedReady(context)).map(({ definition, deleted }) => [
          definition.readyId,
          definition.name,
          definition.folder,
          deleted,
        ]);
      expect(await changed()).toEqual([]);
      const member = { ...context, userId: "report-manager", role: "member" as const };
      for (const change of [{ folder: "Mine" }, { deleted: true }])
        expect(await reports.changeReady(member, report, change)).toMatchObject({
          error: { code: "forbidden" },
        });
      expect(
        await reports.create(context, reportInput, { idempotencyKey: "ready:sample-report-1" }),
      ).toMatchObject({ error: { code: "validation" } });

      const moved = unwrap(await reports.changeReady(context, report, { folder: " Sales " }));
      expect(await changed()).toEqual([["sample-report-1", "Ready", "Sales", false]]);
      const input = { ...reportInput, name: "Renamed", folder: "Sales" };
      expect(
        await reports.changeReady(context, report, { input, expectedRevision: 0 }),
      ).toMatchObject({ error: { code: "conflict" } });
      unwrap(
        await reports.changeReady(context, report, { input, expectedRevision: moved.revision }),
      );
      expect(await changed()).toEqual([["sample-report-1", "Renamed", "Sales", false]]);
      // It is no saved report: neither the lists nor its own id lead to it.
      expect(unwrap(await reports.list(context)).map(({ id }) => id)).not.toContain(moved.id);
      expect(await reports.get(context, moved.id)).toMatchObject({ error: { code: "not_found" } });
      expect(await reports.remove(context, moved.id)).toMatchObject({
        error: { code: "not_found" },
      });
      expect(unwrap(await reports.changedReady(otherContext))).toEqual([]);

      unwrap(await reports.changeReady(context, report, { deleted: true }));
      expect(await changed()).toEqual([["sample-report-1", "Renamed", "Sales", true]]);
      expect(unwrap(await reports.listDeleted(context)).map(({ id }) => id)).not.toContain(
        moved.id,
      );
      expect(await reports.changeReady(context, report, { folder: "x" })).toMatchObject({
        error: { code: "not_found" },
      });
      unwrap(await reports.changeReady(context, report, { deleted: false }));
      expect(await changed()).toEqual([["sample-report-1", "Renamed", "Sales", false]]);
    });
    it("moves a saved report and leaves the rest of it alone", async () => {
      const p = createDefinitionPorts({ ...(await setup()), canManageReports: async () => true });
      const input = { ...reportInput, name: "Movable" };
      const row = unwrap(await p.reports.create(context, input, { idempotencyKey: "m1" }));
      unwrap(await p.reports.move(context, row.id, "Archive"));
      expect(unwrap(await p.reports.get(context, row.id))).toMatchObject({
        ...input,
        folder: "Archive",
      });
      const member = { ...context, userId: "report-manager", role: "member" as const };
      expect(await p.reports.move(member, row.id, "Mine")).toMatchObject({
        error: { code: "forbidden" },
      });
      expect(await p.reports.move(context, row.id, "x".repeat(101))).toMatchObject({
        error: { code: "validation" },
      });
    });
    it("lets a report manager change only their own reports", async () => {
      const p = createDefinitionPorts({ ...(await setup()), canManageReports: async () => true });
      const member = { ...context, userId: "report-manager", role: "member" as const };
      const foreign = unwrap(
        await p.reports.create(
          context,
          { ...reportInput, name: "Admin's" },
          { idempotencyKey: "o1" },
        ),
      );
      const mine = unwrap(
        await p.reports.create(member, { ...reportInput, name: "Mine" }, { idempotencyKey: "o2" }),
      );
      expect(await p.reports.remove(member, foreign.id)).toMatchObject({
        error: { code: "forbidden" },
      });
      expect(
        await p.reports.update(member, { ...reportInput, id: foreign.id }, { expectedRevision: 1 }),
      ).toMatchObject({ error: { code: "forbidden" } });
      unwrap(await p.reports.remove(member, mine.id));
    });
    it("keeps favourites and last views per user", async () => {
      const p = createDefinitionPorts(await setup());
      unwrap(await p.reports.setFavorite(context, "sample-report-1", true));
      unwrap(await p.reports.markViewed(context, "sample-report-1"));
      expect(unwrap(await p.reports.states(context))).toEqual([
        { reportId: "sample-report-1", favorite: true, viewedAt: expect.any(String) },
      ]);
      expect(unwrap(await p.reports.states({ ...context, userId: "somebody" }))).toEqual([]);
      unwrap(await p.reports.setFavorite(context, "sample-report-1", false));
      expect(unwrap(await p.reports.states(context))).toMatchObject([{ favorite: false }]);
    });
    it("keeps one chart per report, for those who may change the report", async () => {
      const p = createDefinitionPorts({ ...(await setup()), canManageReports: async () => true });
      const { id } = unwrap(
        await p.reports.create(
          context,
          { ...reportInput, name: "Charted" },
          { idempotencyKey: "c1" },
        ),
      );
      const chart: ReportChart = {
        type: "pie",
        measure: { function: "count" },
        grouping: { field: "Lead_Source", direction: "asc" },
        order: "value_desc",
        limit: 5,
      };
      expect(unwrap(await p.reports.chart(context, id))).toBeNull();
      unwrap(await p.reports.setChart(context, { id }, chart));
      expect(unwrap(await p.reports.chart(context, id))).toEqual(chart);
      expect(unwrap(await p.reports.chart(otherContext, id))).toBeNull();
      const byMonth = {
        ...chart,
        grouping: { field: "Created_Time", direction: "asc" as const, unit: "month" as const },
      };
      unwrap(await p.reports.setChart(context, { id }, byMonth));
      expect(unwrap(await p.reports.chart(context, id))).toEqual(byMonth);
      for (const wrong of [
        { ...chart, grouping: { field: "Nothing", direction: "asc" } },
        { ...chart, grouping: { field: "Lead_Source", direction: "asc", by: "summary" } },
        { ...chart, grouping: { field: "Created_Time", direction: "asc" } },
        { ...chart, measure: { function: "sum", field: "Last_Name" } },
        { ...chart, limit: 0 },
        { ...chart, type: "kpi" },
      ])
        expect(await p.reports.setChart(context, { id }, wrong as ReportChart)).toMatchObject({
          error: { code: "validation" },
        });
      const member = { ...context, userId: "report-manager", role: "member" as const };
      const builtIn = { id: "sample-report-1", builtIn: { module: "Leads" } };
      for (const [ctx, target, code] of [
        [member, { id }, "forbidden"],
        [member, builtIn, "forbidden"],
        [otherContext, { id }, "not_found"],
        [context, { id: "sample-report-1" }, "not_found"],
      ] as const)
        expect(await p.reports.setChart(ctx, target, chart)).toMatchObject({ error: { code } });
      unwrap(await p.reports.setChart(context, builtIn, chart));
      expect(unwrap(await p.reports.chart(member, "sample-report-1"))).toEqual(chart);
      // An edit keeps a chart that still fits and drops one that does not.
      const edited = { ...reportInput, name: "Charted", id };
      unwrap(await p.reports.update(context, edited, { expectedRevision: 1 }));
      expect(unwrap(await p.reports.chart(context, id))).toEqual(byMonth);
      unwrap(await p.reports.setChart(context, { id }, chart));
      const moved = { ...edited, module: "Accounts", columns: ["Account_Name"] };
      unwrap(await p.reports.update(context, moved, { expectedRevision: 2 }));
      expect(unwrap(await p.reports.chart(context, id))).toBeNull();
      unwrap(await p.reports.setChart(context, builtIn, null));
      expect(unwrap(await p.reports.chart(context, "sample-report-1"))).toBeNull();
    });
    it("rejects unknown fields, wrong criteria types and impossible grouping or aggregates", async () => {
      const p = createDefinitionPorts(await setup());
      const inputs = [
        { ...reportInput, columns: ["Unknown_Field"] },
        { ...reportInput, columns: ["Last_Name", "Last_Name"] },
        { ...reportInput, criteria: { field: "Last_Name", comparator: "equal", value: 12 } },
        { ...reportInput, criteria: { field: "Unknown_Field", comparator: "equal", value: "x" } },
        { ...reportInput, criteria: { field: "Last_Name", comparator: "arbitrary", value: "x" } },
        { ...reportInput, criteria: { groupOperator: "and", group: [null] } },
        { ...reportInput, grouping: ["Last_Name"] },
        { ...reportInput, grouping: [{ field: "Unknown_Field", direction: "asc" }] },
        { ...reportInput, grouping: [{ field: "Lead_Source", direction: "asc", by: "name" }] },
        { ...reportInput, grouping: [{ field: "Created_Time", direction: "asc" }] },
        { ...reportInput, grouping: [{ field: "Last_Name", direction: "asc", unit: "month" }] },
        {
          ...reportInput,
          grouping: [
            { field: "Last_Name", direction: "asc" },
            { field: "Last_Name", direction: "desc" },
          ],
        },
        { ...reportInput, aggregates: ["count"] },
        { ...reportInput, aggregates: [{ field: "Last_Name", function: "sum" }] },
        { ...reportInput, sort: { field: "Unknown_Field", direction: "asc" } },
      ];
      for (const input of inputs)
        expect(
          await p.reports.create(context, input as ReportInput, { idempotencyKey: "invalid" }),
        ).toEqual({ ok: false, error: { code: "validation" } });
      unwrap(
        await p.reports.create(
          context,
          {
            ...reportInput,
            name: "Typed report",
            criteria: { field: "Last_Name", comparator: "contains", value: "Synthetic" },
          },
          { idempotencyKey: "typed" },
        ),
      );
    });
  });
}
function reportInputAsShell() {
  return { module: "Leads", name: "Synthetic assignment", description: "Inactive shell" };
}
