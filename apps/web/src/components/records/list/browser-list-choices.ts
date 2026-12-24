import {
  MAX_CARRIED_VIEWS,
  type ModuleListSettings,
  type ModuleViewsChange,
  type ViewListSettings,
  type ViewTab,
} from "@crm/core/records";
import { isListPresentation } from "@/components/records/presentations/presentation";
import type { ViewSummary } from "@/lib/api/client/http-record-service";
import {
  type PreferenceScope,
  type PreferenceValue,
  readStoredPreference,
} from "@/lib/preferences";
import { LIST_PER_PAGE_OPTIONS } from "@/lib/records/list-search-params";
import { parseColumnWidths } from "./column-widths";

type Carried = NonNullable<ModuleViewsChange["carried"]>[number];

/**
 * The tabs, orders and list settings an older version kept in this browser, for the account to take over, and the
 * keys they are stored under. Null when the browser holds none.
 */
export function browserListChoices(
  scope: PreferenceScope,
  module: string,
  views: readonly Pick<ViewSummary, "id" | "name">[],
  readyPinned: readonly string[] = [],
): {
  carried: readonly Carried[];
  carriedSettings: ModuleListSettings;
  keys: readonly string[];
} | null {
  const keys: string[] = [];
  const readAs = <T extends PreferenceValue>(key: string, kind: T) => {
    const stored = readStoredPreference(scope, key, kind);
    if (stored !== null) keys.push(key);
    return stored;
  };
  const read = (key: string) => readAs(key, "");
  const ids = (key: string) => read(key)?.split(",").filter(Boolean);
  const names = (key: string) => ids(key)?.filter((name) => /^\w{1,140}$/.test(name)) ?? [];
  const pinned = ids(`list.pinned.${module}`);
  const open = ids(`list.open-tabs.${module}`) ?? [];
  const closed = ids(`list.closed-tabs.${module}`) ?? [];
  const tabs = new Map<string, ViewTab>();
  // A ready-made pin that is missing from the person's own list was taken off.
  if (pinned)
    for (const view of views) if (readyPinned.includes(view.name)) tabs.set(view.id, "closed");
  // The latest closed one stands first in the browser and last with the account.
  for (const id of [...closed].reverse()) {
    tabs.delete(id);
    tabs.set(id, "closed");
  }
  for (const [tab, list] of [
    ["open", open],
    ["pinned", pinned ?? []],
  ] as const)
    for (const id of list) {
      tabs.delete(id);
      tabs.set(id, tab);
    }
  const known = new Set(views.map(({ id }) => id));
  const carried = new Map(
    [...tabs].flatMap(([viewId, tab]) => (known.has(viewId) ? [[viewId, { viewId, tab }]] : [])),
  ) as Map<string, Carried>;
  for (const { id } of views) {
    const columns = names(`list.columns.${id}`);
    const fixed = names(`list.fixed.${id}`);
    const widths = parseColumnWidths(read(`list-column-widths:${module}:${id}`) ?? "{}");
    const wrapText = readAs(`list.wrap-text.${id}`, true);
    const settings: ViewListSettings = {
      ...(columns.length ? { columns } : {}),
      ...(fixed.length ? { fixed } : {}),
      ...(Object.keys(widths).length ? { widths } : {}),
      ...(wrapText === null ? {} : { wrapText }),
    };
    if (Object.keys(settings).length)
      carried.set(id, { ...(carried.get(id) ?? { viewId: id }), settings });
    const [field, order] = (read(`list.sort.${id}`) ?? "").split(":");
    // The server refuses the whole choice for one name that is no field.
    if (!field || !/^\w{1,140}$/.test(field)) continue;
    carried.set(id, {
      ...(carried.get(id) ?? { viewId: id }),
      sort: { field, order: order === "desc" ? "desc" : "asc" },
    });
  }
  const presentation = read(`list.presentation.${module}`);
  const perPage = readAs("list.per-page", 0);
  if (!keys.length) return null;
  return {
    carried: [...carried.values()].slice(0, MAX_CARRIED_VIEWS),
    carriedSettings: {
      ...(isListPresentation(presentation) ? { presentation } : {}),
      ...(perPage && LIST_PER_PAGE_OPTIONS.some((size) => size === perPage) ? { perPage } : {}),
    },
    keys,
  };
}
