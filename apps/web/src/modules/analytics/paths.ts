import {
  DASHBOARD_PERIODS,
  type DashboardPeriod,
  type DashboardPeriodName,
} from "@crm/core/dashboards/types";
import { isRecordDay } from "@crm/core/format";
import type { RecordsRequest } from "./port";

export function dashboardPath(orgSlug: string, id?: string): string {
  const root = `/crm/${encodeURIComponent(orgSlug)}/tab/Dashboards`;
  return id ? `${root}/${encodeURIComponent(id)}` : root;
}

export const manageDashboardsPath = (orgSlug: string) => `${dashboardPath(orgSlug)}/manage`;
export const deletedDashboardsPath = (orgSlug: string) => `${dashboardPath(orgSlug)}/deleted`;
/** One component of a dashboard alone. */
export const componentPath = (orgSlug: string, id: string, component: string) =>
  `${dashboardPath(orgSlug, id)}?${new URLSearchParams({ component })}`;

const periodText = (period: DashboardPeriod | null) =>
  period === null ? "all" : typeof period === "string" ? period : `${period.from}..${period.to}`;
function readPeriod(text: string): DashboardPeriod | null | undefined {
  if (text === "all") return null;
  if ((DASHBOARD_PERIODS as readonly string[]).includes(text)) return text as DashboardPeriodName;
  const [from = "", to = ""] = text.split("..");
  return isRecordDay(from) && isRecordDay(to) && from <= to ? { from, to } : undefined;
}

/** Address of the records behind one element, so that back, reload and new tab work. */
export function recordsPath(orgSlug: string, id: string, request: RecordsRequest): string {
  const params = new URLSearchParams({ component: request.component });
  if (request.group === null) params.set("empty", "1");
  else if (request.group !== undefined) params.set("group", request.group);
  if (request.breakdown === null) params.set("emptyColumn", "1");
  else if (request.breakdown !== undefined) params.set("column", request.breakdown);
  if (request.row !== undefined) params.set("row", String(request.row));
  if (request.previous) params.set("previous", "1");
  if (request.period !== undefined) params.set("period", periodText(request.period));
  if (request.filter) params.set("filter", JSON.stringify(request.filter));
  if (request.wide) params.set("dashboardFilter", JSON.stringify(request.wide));
  return `${dashboardPath(orgSlug, id)}/records?${params}`;
}

/** The server checks what it holds; here it only has to be an object. */
function readFilter<T extends object>(text: string | undefined): T | undefined {
  if (!text) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null ? (value as T) : undefined;
  } catch {
    return undefined;
  }
}

export function readRecordsRequest(
  params: Readonly<Record<string, string | readonly string[] | undefined>>,
): RecordsRequest | null {
  const one = (name: string) => {
    const value = params[name];
    return typeof value === "string" ? value : undefined;
  };
  const component = one("component");
  if (!component) return null;
  const group = one("empty") ? null : one("group");
  const breakdown = one("emptyColumn") ? null : one("column");
  const row = Number(one("row"));
  const period = readPeriod(one("period") ?? "");
  const filter = readFilter<NonNullable<RecordsRequest["filter"]>>(one("filter"));
  const wide = readFilter<NonNullable<RecordsRequest["wide"]>>(one("dashboardFilter"));
  return {
    component,
    ...(group === undefined ? {} : { group }),
    ...(breakdown === undefined ? {} : { breakdown }),
    ...(one("row") !== undefined && Number.isInteger(row) && row >= 0 ? { row } : {}),
    ...(one("previous") ? { previous: true } : {}),
    ...(period === undefined ? {} : { period }),
    ...(filter ? { filter } : {}),
    ...(wide ? { wide } : {}),
  };
}
