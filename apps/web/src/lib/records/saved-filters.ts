import type { ListQuery } from "@crm/core/records";
import type { SystemEditorKind } from "@/components/records/list/system-filter-editor";
import { systemFilterValue } from "@/components/records/list/system-filter-editor";
import { panelFiltersToCriteria } from "./filter-criteria";
import { type AppliedListFilter, NO_LIST_FILTER } from "./list-filter-state";

const PANEL_KEYS = [
  "filters",
  "activity",
  "campaign",
  "systemDrafts",
  "related",
  "relatedDrafts",
] as const satisfies readonly (keyof AppliedListFilter)[];

/** What a saved filter keeps: the choices of the panel, not the instants they came out as. */
export function savedValueOf(applied: AppliedListFilter): Record<string, unknown> {
  return JSON.parse(
    JSON.stringify(Object.fromEntries(PANEL_KEYS.map((key) => [key, applied[key]]))),
  );
}

/** The panel state of a saved filter. "Today" in it is the day it is opened. */
export function appliedFromSaved(
  value: Readonly<Record<string, unknown>>,
  kindOf: (itemId: string) => SystemEditorKind | undefined,
  now: Date,
  timeZone: string,
): AppliedListFilter {
  try {
    const applied: AppliedListFilter = { ...NO_LIST_FILTER };
    for (const key of PANEL_KEYS) if (value[key]) Object.assign(applied, { [key]: value[key] });
    const system = Object.entries(applied.systemDrafts).flatMap(([itemId, draft]) => {
      const kind = kindOf(itemId);
      return kind ? [systemFilterValue(kind, draft, now, timeZone)] : [];
    });
    if (system.length) applied.system = Object.assign({}, ...system);
    panelQuery(applied);
    return applied;
  } catch {
    // Written by another version of the panel or through the API: the list must open all the same.
    return NO_LIST_FILTER;
  }
}

/** The part of a list or count request that the panel decides. */
export function panelQuery(
  applied: AppliedListFilter,
): Pick<
  ListQuery,
  "filters" | "activityFilter" | "campaignFilter" | "systemFilters" | "relatedModules"
> {
  const filters = panelFiltersToCriteria(
    applied.filters.map((row) => ({
      field: row.itemId,
      operatorId: row.operatorId,
      value: row.value,
      daysUnit: row.daysUnit,
    })),
  );
  return {
    ...(filters ? { filters } : {}),
    ...(applied.activity ? { activityFilter: applied.activity } : {}),
    ...(applied.campaign ? { campaignFilter: applied.campaign } : {}),
    ...(applied.system ? { systemFilters: applied.system } : {}),
    ...(applied.related ? { relatedModules: applied.related } : {}),
  };
}

const ordered = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(ordered)
    : value && typeof value === "object"
      ? Object.entries(value)
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([key, item]) => [key, ordered(item)])
      : value;

/** The database keeps the keys of a stored filter in an order of its own. */
export function sameSavedValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));
}
