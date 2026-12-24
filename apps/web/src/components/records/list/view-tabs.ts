import type { ViewSummary } from "@/lib/api/client/http-record-service";

export interface ViewTabs {
  /** Ids of the views that keep a tab. */
  pinned: readonly string[];
  /** Ids of those opened and not closed. */
  open: readonly string[];
  /** Closed ones, the latest first. */
  closed: readonly string[];
}

const MAX_CLOSED = 5;

/** The tabs of a person's list. `readyPinned` names the views that keep one until it is taken off. */
export function viewTabs(
  views: readonly Pick<ViewSummary, "id" | "name" | "tab" | "tabAt">[],
  readyPinned: readonly string[] = [],
): ViewTabs {
  const ready = readyPinned.flatMap(
    (name) => views.find((view) => view.name === name && !view.tab)?.id ?? [],
  );
  const at = (tab: "pinned" | "open" | "closed") =>
    views
      .filter((view) => view.tab === tab)
      .sort((a, b) => String(a.tabAt).localeCompare(String(b.tabAt)))
      .map(({ id }) => id);
  return {
    pinned: [...ready, ...at("pinned")],
    open: at("open"),
    closed: at("closed").reverse().slice(0, MAX_CLOSED),
  };
}

/** The views a person has opened, the latest first. */
export function lastUsedViews<View extends Pick<ViewSummary, "lastUsedAt">>(
  views: readonly View[],
): View[] {
  return views
    .filter((view) => view.lastUsedAt)
    .sort((a, b) => String(b.lastUsedAt).localeCompare(String(a.lastUsedAt)));
}
