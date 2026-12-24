import { MAX_CARRIED_VIEWS, type ModuleViewsChange, type ViewTab } from "@crm/core/records";
import type { ViewSummary } from "@/lib/api/client/http-record-service";
import { type PreferenceScope, readStoredPreference } from "@/lib/preferences";

/**
 * The tabs and orders an older version kept in this browser, for the account to take over, and the
 * keys they are stored under. Null when the browser holds none.
 */
export function browserListChoices(
  scope: PreferenceScope,
  module: string,
  views: readonly Pick<ViewSummary, "id" | "name">[],
  readyPinned: readonly string[] = [],
): { carried: NonNullable<ModuleViewsChange["carried"]>; keys: readonly string[] } | null {
  const keys: string[] = [];
  const read = (key: string) => {
    const stored = readStoredPreference(scope, key);
    if (stored !== null) keys.push(key);
    return stored;
  };
  const ids = (key: string) => read(key)?.split(",").filter(Boolean);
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
  ) as Map<
    string,
    { viewId: string; tab?: ViewTab; sort?: { field: string; order: "asc" | "desc" } }
  >;
  for (const { id } of views) {
    const [field, order] = (read(`list.sort.${id}`) ?? "").split(":");
    // The server refuses the whole choice for one name that is no field.
    if (!field || !/^\w{1,140}$/.test(field)) continue;
    carried.set(id, {
      ...(carried.get(id) ?? { viewId: id }),
      sort: { field, order: order === "desc" ? "desc" : "asc" },
    });
  }
  return keys.length ? { carried: [...carried.values()].slice(0, MAX_CARRIED_VIEWS), keys } : null;
}
