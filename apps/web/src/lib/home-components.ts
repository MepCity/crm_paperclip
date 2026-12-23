import { type OrgContext, userNameMap } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import type { DashboardComponent, DashboardPeriod } from "@crm/core/dashboards";
import { ForbiddenError, NotFoundError } from "@crm/core/errors";
import type { HomeComponent } from "@crm/core/home-pages/model";
import { CURRENCY_FIELD, type FieldDefinition, type RecordData } from "@crm/core/records";
import { ORG_OVERVIEW_ID, PIPELINE } from "@/modules/analytics/ready-made";
import { HOME_ROWS, type HomeResult, type HomeResults } from "@/modules/home/port";
import type { ReportResult } from "@/modules/reports/port";
import { DEFAULT_WORKQUEUE_PERIOD, type WorkqueuePeriod } from "@/modules/workqueue/periods";
import { loadQueue } from "@/modules/workqueue/queues";
import { permissionAllows } from "./access/route-permission";
import { findDashboard, runComponents } from "./dashboards/dashboards";
import { runStoredReport } from "./definitions/reports";
import { loadUserFormat } from "./format-settings";
import { getKioskRunner } from "./kiosks";
import { getRecordHistoryService, getRecordService } from "./records";

const MISSING: HomeResult = { state: "unavailable", reason: "missing" };
const FORBIDDEN: HomeResult = { state: "unavailable", reason: "forbidden" };
const ACTIVITIES = [
  ["tasks", "Tasks"],
  ["meetings", "Events"],
  ["calls", "Calls"],
] as const;

type Part<K extends HomeComponent["kind"]> = Extract<HomeComponent, { kind: K }>;

/**
 * What the components show to `ctx`. Whoever built the page decides only which components it has:
 * every record, number and name below is read as the person who looks.
 */
export async function runHomeComponents(
  ctx: OrgContext,
  components: readonly HomeComponent[],
  period: WorkqueuePeriod = DEFAULT_WORKQUEUE_PERIOD,
): Promise<HomeResults> {
  const snapshot = await getAccessSnapshot(ctx);
  const service = getRecordService(ctx);
  const maySee = (module: string) => permissionAllows(snapshot, { module, action: "view" });
  const mayOpen = (feature: "analytics" | "reports") =>
    permissionAllows(snapshot, { feature, action: "view" });
  let people: Promise<Map<string, string>> | undefined;

  async function table(
    module: string,
    columns: readonly FieldDefinition[],
    records: readonly RecordData[],
    rowCount: number,
  ): Promise<ReportResult> {
    people ??= userNameMap(ctx);
    return {
      id: "",
      name: "",
      description: "",
      module,
      relations: [],
      systemReport: true,
      columns: columns.map((field) => ({ label: field.label, field })),
      grouping: [],
      aggregates: [],
      rows: records.map(({ id, fields }) => {
        const currency = fields[CURRENCY_FIELD];
        const own = typeof currency === "string" ? currency : null;
        return {
          id,
          values: columns.map(({ apiName }) => fields[apiName] ?? null),
          currencies: columns.map(({ dataType }) => (dataType === "currency" ? own : null)),
        };
      }),
      rowCount,
      groups: [],
      totals: [],
      ownerNames: Object.fromEntries(await people),
      currency: null,
      timeZone: (await loadUserFormat(ctx)).timeZone,
      notes: [],
      chart: null,
      updatedAt: new Date().toISOString(),
    };
  }

  async function view({ module, viewId }: Part<"view">): Promise<HomeResult> {
    if (!maySee(module)) return FORBIDDEN;
    const [{ fields }, views] = await Promise.all([
      service.getModule(module),
      service.listViews(module),
    ]);
    // Another person's private view is not in the list, so it reads as missing.
    const found = views.find(({ id }) => id === viewId);
    if (!found) return MISSING;
    const query = { viewId, page: 1, perPage: HOME_ROWS };
    const [{ records }, count] = await Promise.all([
      service.list(module, query),
      service.count(module, query),
    ]);
    const columns = found.columns.flatMap((name) => fields.find((f) => f.apiName === name) ?? []);
    return {
      state: "records",
      viewId,
      name: found.name,
      systemDefined: found.systemDefined,
      table: await table(module, columns, records, count),
    };
  }

  async function report({ reportId }: Part<"report">): Promise<HomeResult> {
    if (!mayOpen("reports")) return FORBIDDEN;
    const result = await runStoredReport(ctx, reportId, { limit: HOME_ROWS });
    return result ? { state: "report", table: result } : MISSING;
  }

  async function activities(): Promise<HomeResult> {
    const history = getRecordHistoryService(ctx);
    const { timeZone } = await loadUserFormat(ctx);
    const options = { period, timeZone };
    const lists = await Promise.all(
      ACTIVITIES.map(async ([id, module]) => {
        if (!maySee(module)) return [];
        const queue = await loadQueue(service, history, id, 1, new Date(), options);
        const { columns, result, count } = queue;
        return [{ id, table: await table(module, columns, result.records, count) }];
      }),
    );
    return lists.some(({ length }) => length)
      ? { state: "activities", lists: lists.flat() }
      : FORBIDDEN;
  }

  let kiosks: ReturnType<ReturnType<typeof getKioskRunner>["offered"]> | undefined;
  async function kiosk({ placeId }: Part<"kiosk">): Promise<HomeResult> {
    kiosks ??= getKioskRunner().offered(ctx, { kind: "home" });
    const found = (await kiosks).find(({ id }) => id === placeId);
    return found ? { state: "kiosk", title: found.title, description: found.description } : MISSING;
  }

  const dashboards = new Map<string, ReturnType<typeof findDashboard>>();
  async function dashboard({ dashboardId, componentId }: Part<"dashboard">): Promise<HomeResult> {
    if (!mayOpen("analytics")) return FORBIDDEN;
    const wanted = dashboards.get(dashboardId) ?? findDashboard(ctx, dashboardId);
    dashboards.set(dashboardId, wanted);
    const found = await wanted;
    const component = found?.components.find(({ id }) => id === componentId);
    if (!found || !component) return MISSING;
    return drawn(component, found.period, dashboardId);
  }
  async function drawn(
    component: DashboardComponent,
    shownPeriod: DashboardPeriod | null,
    dashboardId: string | null,
  ): Promise<HomeResult> {
    const [result] = (await runComponents(ctx, [component], shownPeriod)).results;
    if (!result) return MISSING;
    return {
      state: "dashboard",
      dashboardId,
      readyMade: dashboardId === null || dashboardId === ORG_OVERVIEW_ID,
      period: shownPeriod,
      component,
      result,
    };
  }

  const run = (component: HomeComponent): Promise<HomeResult> | null => {
    switch (component.kind) {
      case "dashboard":
        return dashboard(component);
      case "pipeline":
        return drawn(PIPELINE, null, null);
      case "view":
        return view(component);
      case "report":
        return report(component);
      case "activities":
        return activities();
      case "kiosk":
        return kiosk(component);
      default:
        // Text and links are in the page itself.
        return null;
    }
  };
  const entries = await Promise.all(
    components.map(async (component) => {
      try {
        const result = await run(component);
        return result ? [[component.id, result] as const] : [];
      } catch (error) {
        // One broken component must not take the others with it.
        if (error instanceof ForbiddenError) return [[component.id, FORBIDDEN] as const];
        if (error instanceof NotFoundError) return [[component.id, MISSING] as const];
        console.error("A home page component failed", error);
        return [[component.id, { state: "unavailable", reason: "failed" } as const] as const];
      }
    }),
  );
  return Object.fromEntries(entries.flat());
}
