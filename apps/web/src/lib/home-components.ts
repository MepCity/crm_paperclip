import { type OrgContext, userNameMap } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import type { DashboardComponent, DashboardPeriod } from "@crm/core/dashboards";
import { ForbiddenError, NotFoundError } from "@crm/core/errors";
import { startOfZonedDay } from "@crm/core/format";
import {
  APPOINTMENTS_TODAY,
  type HomeComponent,
  type HomePeriod,
} from "@crm/core/home-pages/model";
import {
  type Criteria,
  CURRENCY_FIELD,
  type FieldDefinition,
  type RecordData,
} from "@crm/core/records";
import { isReadyDashboard, PIPELINE } from "@/modules/analytics/ready-made";
import {
  HOME_ROWS,
  type HomeActivity,
  type HomeResult,
  type HomeResults,
} from "@/modules/home/port";
import type { ReportResult } from "@/modules/reports/port";
import { loadQueue } from "@/modules/workqueue/queues";
import { permissionAllows } from "./access/route-permission";
import { findDashboard, runComponents } from "./dashboards/dashboards";
import { runStoredReport } from "./definitions/reports";
import { loadUserFormat } from "./format-settings";
import { getKioskRunner } from "./kiosks";
import { getPageRecords, getRecordHistoryService } from "./records";

const MISSING: HomeResult = { state: "unavailable", reason: "missing" };
const FORBIDDEN: HomeResult = { state: "unavailable", reason: "forbidden" };
/** Of each kind its name, its time and what is told about it; the related records come last. */
const ACTIVITIES = [
  ["tasks", "Tasks", ["Subject", "Due_Date", "Status", "Priority", "Who_Id", "What_Id"]],
  ["meetings", "Events", ["Event_Title", "Start_DateTime", "End_DateTime", "Who_Id", "What_Id"]],
  [
    "appointments",
    "Appointments__s",
    ["Appointment_Name", "Appointment_Start_Time", "Status", "Service_Name", "Appointment_For"],
  ],
  ["calls", "Calls", ["Subject", "Call_Start_Time", "Call_Type", "Who_Id", "What_Id"]],
] as const;
const TODAYS_APPOINTMENTS: Criteria = {
  field: "Appointment_Start_Time",
  comparator: "equal",
  value: { token: "TODAY" },
};

type Part<K extends HomeComponent["kind"]> = Extract<HomeComponent, { kind: K }>;

/**
 * What the components show to `ctx`. Whoever built the page decides only which components it has:
 * every record, number and name below is read as the person who looks.
 */
export async function runHomeComponents(
  ctx: OrgContext,
  components: readonly HomeComponent[],
  period: HomePeriod = "today",
): Promise<HomeResults> {
  const snapshot = await getAccessSnapshot(ctx);
  const service = getPageRecords(ctx);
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
    const today = viewId === APPOINTMENTS_TODAY;
    const found = views.find(({ id }) => id === (today ? "my-appointments" : viewId));
    if (!found) return MISSING;
    const query = {
      viewId: found.id,
      page: 1,
      perPage: HOME_ROWS,
      ...(today ? { filters: TODAYS_APPOINTMENTS } : {}),
    };
    const [{ records }, count] = await Promise.all([
      service.list(module, query),
      service.count(module, query),
    ]);
    const columns = found.columns.flatMap((name) => fields.find((f) => f.apiName === name) ?? []);
    return {
      state: "records",
      viewId: found.id,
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
    const now = new Date();
    const kinds = await Promise.all(
      ACTIVITIES.map(async ([id, module, names]) => {
        if (!maySee(module)) return null;
        const read = (part: "overdue" | HomePeriod) =>
          loadQueue(service, history, id, 1, now, { period: part, timeZone });
        const [{ fields }, late, coming] = await Promise.all([
          service.getModule(module),
          read("overdue"),
          read(period),
        ]);
        const overdue = new Set(late.result.records.map((record) => record.id));
        // Earlier today or this week is overdue and of the period at once: it is listed once.
        const records = [
          ...late.result.records,
          ...coming.result.records.filter((record) => !overdue.has(record.id)),
        ];
        const at = (record: RecordData) => {
          const value = String(record.fields[names[1]] ?? "");
          return value.length === 10 ? startOfZonedDay(value, timeZone) : Date.parse(value);
        };
        return {
          cut: late.result.moreRecords || coming.result.moreRecords,
          list: {
            id,
            table: await table(
              module,
              names.flatMap((name) => fields.find(({ apiName }) => apiName === name) ?? []),
              records,
              records.length,
            ),
          },
          items: records.map((record) => ({
            kind: id,
            id: record.id,
            at: at(record),
            late: overdue.has(record.id),
            allDay: id === "tasks" || record.fields.All_day === true,
          })),
        };
      }),
    );
    const open = kinds.filter((kind) => kind !== null);
    if (!open.length) return FORBIDDEN;
    const items: HomeActivity[] = open.flatMap((kind) => kind.items).sort((a, b) => a.at - b.at);
    return {
      state: "activities",
      lists: open.map(({ list }) => list),
      items,
      cut: open.some(({ cut }) => cut),
    };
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
      readyMade: dashboardId === null || isReadyDashboard(dashboardId),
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
