import { type OrgContext, userNameMap } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { fieldsOf } from "@crm/core/canvas/access";
import type { DashboardComponent, DashboardPeriod } from "@crm/core/dashboards";
import { ForbiddenError, NotFoundError, ValidationError } from "@crm/core/errors";
import { startOfZonedDay, zonedDay } from "@crm/core/format";
import {
  APPOINTMENTS_TODAY,
  HOME_ACTIVITIES,
  HOME_ACTIVITY_KINDS,
  type HomeActivities,
  type HomeComponent,
  type HomeLists,
  type HomePeriod,
} from "@crm/core/home-pages/model";
import { getQuery, queryTextById } from "@crm/core/queries";
import {
  type Criteria,
  CURRENCY_FIELD,
  type FieldDefinition,
  type RecordData,
} from "@crm/core/records";
import { nameField } from "@/modules/analytics/compute";
import { PIPELINE } from "@/modules/analytics/ready-made";
import {
  HOME_ACTIVITY_FIELDS,
  HOME_ACTIVITY_ROWS,
  HOME_ROWS,
  type HomeAccess,
  type HomeActivity,
  type HomeListState,
  type HomeResult,
  type HomeResults,
} from "@/modules/home/port";
import type { ReportResult } from "@/modules/reports/port";
import { loadQueue } from "@/modules/workqueue/queues";
import { isQueueSortable } from "@/modules/workqueue/sort";
import { answerQuery } from "@/server/developer/queries";
import { permissionAllows } from "./access/route-permission";
import { getCanvas } from "./canvas";
import { getWidgets } from "./client-code";
import { findDashboard, runComponents } from "./dashboards/dashboards";
import { runStoredReport } from "./definitions/reports";
import { loadUserFormat } from "./format-settings";
import { getHomePages } from "./home-pages";
import { getKioskRunner } from "./kiosks";
import { getPageRecords, getRecordHistoryService } from "./records";

const MISSING: HomeResult = { state: "unavailable", reason: "missing" };
const FORBIDDEN: HomeResult = { state: "unavailable", reason: "forbidden" };
const TODAYS_APPOINTMENTS: Criteria = {
  field: "Appointment_Start_Time",
  comparator: "equal",
  value: { token: "TODAY" },
};

/** How the person looks at the page. */
export interface HomeLook {
  activities?: Pick<HomeActivities, "period" | "columns">;
  /** Of every list among the components; the first page in the order of its view when absent. */
  list?: HomeListState | null;
  /** The columns and page sizes the person chose, by component. */
  lists?: HomeLists;
  designId?: string;
}

type Part<K extends HomeComponent["kind"]> = Extract<HomeComponent, { kind: K }>;

/**
 * What the components show to `ctx`. Whoever built the page decides only which components it has:
 * every record, number and name below is read as the person who looks.
 */
export async function runHomeComponents(
  ctx: OrgContext,
  components: readonly HomeComponent[],
  { activities: chosen = HOME_ACTIVITIES, list = null, lists = {}, designId }: HomeLook = {},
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

  const accessOf = (records: readonly RecordData[]): HomeAccess =>
    Object.fromEntries(
      records.flatMap(({ id, $access }) => ($access ? [[id, $access] as const] : [])),
    );

  async function view({ id, module, viewId, canvasId }: Part<"view">): Promise<HomeResult> {
    if (!maySee(module)) return FORBIDDEN;
    const [{ fields }, views, canvas] = await Promise.all([
      service.getModule(module),
      service.listViews(module),
      canvasId
        ? getCanvas()
            .listDesigns(ctx, module)
            .then((designs) => designs.find(({ id }) => id === canvasId))
        : undefined,
    ]);
    if (canvasId && !canvas) return FORBIDDEN;
    // Another person's private view is not in the list, so it reads as missing.
    const { perPage = HOME_ROWS, columns: wantedColumns } = lists[id] ?? {};
    const today = viewId === APPOINTMENTS_TODAY;
    const found = views.find((item) => item.id === (today ? "my-appointments" : viewId));
    if (!found) return MISSING;
    const sortable = fields.filter(isQueueSortable);
    const sort = sortable.some(({ apiName }) => apiName === list?.sort?.field) ? list?.sort : null;
    const byField = new Set(fields.map(({ apiName }) => apiName));
    const canvasFields = canvas
      ? [
          ...new Set([
            ...fieldsOf(canvas.definition),
            ...found.columns,
            "Owner",
            nameField(module, byField) ?? "",
          ]),
        ].filter((name) => byField.has(name))
      : undefined;
    const query = {
      viewId: found.id,
      perPage,
      ...(canvasFields?.length ? { fields: canvasFields } : {}),
      ...(today ? { filters: TODAYS_APPOINTMENTS } : {}),
      ...(sort ? { sort } : {}),
    };
    const wanted = list?.page ?? 1;
    const [count, first] = await Promise.all([
      service.count(module, {
        viewId: found.id,
        ...(today ? { filters: TODAYS_APPOINTMENTS } : {}),
      }),
      service.list(module, { ...query, page: wanted }),
    ]);
    // Records may have left the list since its last page was opened.
    const page = Math.min(wanted, Math.max(1, Math.ceil(count / perPage)));
    const { records } = page === wanted ? first : await service.list(module, { ...query, page });
    // Without the chosen fields the person may no longer see; the view's own when none is left.
    const known = (names: readonly string[]) =>
      names.flatMap((name) => fields.find((field) => field.apiName === name) ?? []);
    const chosenColumns = known(wantedColumns ?? []);
    const columns = canvasFields
      ? known(canvasFields)
      : chosenColumns.length
        ? chosenColumns
        : known(found.columns);
    return {
      state: "records",
      ...(canvas ? { canvas } : {}),
      viewId: found.id,
      name: found.name,
      systemDefined: found.systemDefined,
      table: await table(module, columns, records, count),
      page,
      perPage,
      nameField: nameField(module, new Set(columns.map(({ apiName }) => apiName))) ?? null,
      done: records
        .filter(({ fields: values }) => module === "Tasks" && values.Status === "Completed")
        .map((record) => record.id),
      sortable: sortable.map(({ apiName, label }) => ({ apiName, label })),
      access: accessOf(records),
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
    const today = zonedDay(now, timeZone);
    const { period } = chosen;
    const kinds = await Promise.all(
      HOME_ACTIVITY_KINDS.map(async (id) => {
        const { module, name, start, required, standard } = HOME_ACTIVITY_FIELDS[id];
        if (!maySee(module)) return null;
        const read = (part: "overdue" | HomePeriod) =>
          loadQueue(service, history, id, 1, now, {
            period: part,
            timeZone,
            perPage: HOME_ACTIVITY_ROWS,
            sort: { field: start, order: "asc" },
          });
        const found = await Promise.all([
          service.getModule(module),
          read("overdue"),
          read(period),
        ]).catch((error: unknown) => {
          // Whoever may not see the date of one kind still finds the others.
          if (error instanceof ForbiddenError) return null;
          throw error;
        });
        if (!found) return null;
        const [{ fields }, late, coming] = found;
        const overdue = new Set(late.result.records.map((record) => record.id));
        // Earlier today or this week is overdue and of the period at once: it is listed once.
        const records = [
          ...late.result.records,
          ...coming.result.records.filter((record) => !overdue.has(record.id)),
        ];
        // A masked field is no date: then nothing says when it is or that it is late.
        const at = (record: RecordData) => {
          const value = String(record.fields[start] ?? "");
          const time = value.length === 10 ? startOfZonedDay(value, timeZone) : Date.parse(value);
          return Number.isFinite(time) ? time : null;
        };
        const isLate = (record: RecordData) => {
          // More may be overdue than are listed, so those of the period are asked themselves.
          if (overdue.has(record.id)) return true;
          const value = String(record.fields[start] ?? "");
          if (id === "tasks") return /^\d{4}-\d{2}-\d{2}$/.test(value) && value < today;
          if (id === "appointments") return record.fields.Status === "Overdue";
          return id === "calls" && Date.parse(value) < now.getTime();
        };
        const told = [name, start, ...(chosen.columns[id] ?? standard), ...required];
        return {
          cut: late.result.moreRecords || coming.result.moreRecords,
          access: accessOf(records),
          list: {
            id,
            table: await table(
              module,
              [...new Set<string>(told)].flatMap(
                (column) => fields.find(({ apiName }) => apiName === column) ?? [],
              ),
              records,
              records.length,
            ),
          },
          items: records.map((record) => ({
            kind: id,
            id: record.id,
            at: at(record),
            late: isLate(record),
            allDay: id === "tasks" || record.fields.All_day === true,
          })),
        };
      }),
    );
    const open = kinds.filter((kind) => kind !== null);
    if (!open.length) return FORBIDDEN;
    const items: HomeActivity[] = open
      .flatMap((kind) => kind.items)
      .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || 0);
    return {
      state: "activities",
      lists: open.map(({ list }) => list),
      items,
      cut: open.some(({ cut }) => cut),
      access: Object.assign({}, ...open.map(({ access }) => access)),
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
      period: shownPeriod,
      component,
      result,
    };
  }

  let widgets: ReturnType<ReturnType<typeof getWidgets>["offered"]> | undefined;
  async function widget({ widgetId }: Part<"widget">): Promise<HomeResult> {
    widgets ??= getWidgets().offered(ctx, null);
    const found = (await widgets).find(({ id }) => id === widgetId);
    return found ? { state: "widget", widgetId, title: found.name } : FORBIDDEN;
  }

  let openedHome: ReturnType<ReturnType<typeof getHomePages>["personal"]> | undefined;
  async function query({ id, queryId }: Part<"query">): Promise<HomeResult> {
    let text: string;
    if (designId) {
      openedHome ??= getHomePages().personal(ctx);
      const { current } = await openedHome;
      if (
        current.id !== designId ||
        !current.canvas ||
        !current.components.some(
          (component) =>
            component.kind === "query" && component.id === id && component.queryId === queryId,
        )
      )
        return FORBIDDEN;
      text = await queryTextById(ctx, queryId);
    } else {
      // A designer can preview a query they can already open directly.
      text = (await getQuery(ctx, queryId)).text;
    }
    const start = performance.now();
    const result = await answerQuery(ctx, text, {}).catch((error) => {
      if (
        error instanceof ValidationError &&
        ["queryModule", "queryField", "queryFieldKind"].includes(error.messageKey ?? "")
      )
        return null;
      throw error;
    });
    if (!result) return FORBIDDEN;
    return {
      state: "query",
      result: { ...result, milliseconds: Math.round(performance.now() - start) },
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
      case "query":
        return query(component);
      case "widget":
        return widget(component);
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
