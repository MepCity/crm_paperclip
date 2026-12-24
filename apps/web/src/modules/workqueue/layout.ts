import type { SortSpec } from "@crm/core/records";
import {
  HOME_QUEUE_VIEW,
  type QueueLayoutType,
  queueKey,
  type WorkQueue,
  type WorkQueueEntry,
  type WorkQueueView,
} from "@crm/core/work-queues/types";
import { DEFAULT_WORKQUEUE_PERIOD } from "./periods";
import { type QueueId, queueDefinitions } from "./queues";
import { queueSortParam } from "./sort";

/**
 * The row with the person and the choice of other people's queues. The reference CRM has no such
 * row for its managers and the choice is not built, so it is off.
 */
export const OFFERS_USER_CHOICE: boolean = false;

/** The activity queues stay on top, whichever queue view is open. */
export const ACTIVITY_SECTION = "My Open Activity";
export const activityQueueIds: readonly QueueId[] = queueDefinitions
  .filter((queue) => queue.section === ACTIVITY_SECTION)
  .map((queue) => queue.id);
const homeQueues = queueDefinitions.filter((queue) => queue.section !== ACTIVITY_SECTION);

/** One row of a queue view: a ready-made queue or one somebody made. */
export interface QueueRowData {
  id: string;
  module: string;
  entry: WorkQueueEntry;
  /** Absent for a ready-made queue. */
  made?: WorkQueue;
}

/**
 * The queues of a view in their order. Ready-made queues nobody moved yet come first in
 * "My Workqueue", so a queue added in a later release appears for everyone.
 */
export function queueRows(view: Pick<WorkQueueView, "id" | "queues">): QueueRowData[] {
  const rows = view.queues.flatMap((entry): QueueRowData[] => {
    if (!("ready" in entry)) return [{ id: entry.id, module: entry.module, entry, made: entry }];
    const ready = homeQueues.find((queue) => queue.id === entry.ready);
    return ready ? [{ id: ready.id, module: ready.module, entry }] : [];
  });
  if (view.id !== HOME_QUEUE_VIEW) return rows;
  const placed = new Set(rows.map((row) => row.id));
  return [
    ...homeQueues
      .filter((queue) => !placed.has(queue.id))
      .map((queue) => ({ id: queue.id, module: queue.module, entry: { ready: queue.id } })),
    ...rows,
  ];
}

/** One section per module, or a single one without a name for the plain list. */
export const shownSections = <Row extends { module: string }>(
  rows: readonly Row[],
  layout: QueueLayoutType,
): { module: string; rows: Row[] }[] =>
  layout === "category"
    ? queueSections(rows)
    : rows.length
      ? [{ module: "", rows: [...rows] }]
      : [];

/** Rows by module, a section standing where its first queue stands. */
export function queueSections<Row extends { module: string }>(
  rows: readonly Row[],
): { module: string; rows: Row[] }[] {
  const sections = new Map<string, Row[]>();
  for (const row of rows) sections.set(row.module, [...(sections.get(row.module) ?? []), row]);
  return [...sections].map(([module, rows]) => ({ module, rows }));
}

export const isQueueHidden = (hidden: readonly string[], viewId: string, id: string) =>
  hidden.includes(queueKey(viewId, id));

/** Swaps an item with its neighbour; at the end of the list nothing changes. */
export function moved<T>(items: readonly T[], index: number, by: -1 | 1): T[] {
  const next = [...items];
  const [item] = next.splice(index, 1);
  if (item !== undefined) next.splice(Math.max(0, index + by), 0, item);
  return next;
}

/** Puts an item in the place of another one, as a drag does. */
export function dropped<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export type MissingChoice = "view" | "queue";

/**
 * What the page opens: the address first, then the last choice of this person. A choice that is
 * gone (deleted, or no longer shared) falls back to "My Workqueue" and is named as missing.
 */
export function openedQueue(
  views: readonly WorkQueueView[],
  address: { view?: string; queue?: string },
  last: { currentView: string | null; currentQueue: string | null },
): { view: WorkQueueView; queue: string; missing?: MissingChoice } {
  const home = views.find((view) => view.id === HOME_QUEUE_VIEW);
  if (!home) throw new Error("The home queue view is always listed.");
  const named = address.view ?? (address.queue ? HOME_QUEUE_VIEW : last.currentView);
  const view = named ? views.find(({ id }) => id === named) : home;
  if (!view) return { view: home, queue: "tasks", missing: "view" };
  const wanted = address.queue ?? (address.view ? null : last.currentQueue);
  const rows = queueRows(view);
  if (!wanted)
    return { view, queue: (view.id === HOME_QUEUE_VIEW ? undefined : rows[0]?.id) ?? "tasks" };
  const known =
    activityQueueIds.some((id) => id === wanted) || rows.some((row) => row.id === wanted);
  return known ? { view, queue: wanted } : { view, queue: "tasks", missing: "queue" };
}

export function workqueueHref(
  base: string,
  {
    view = HOME_QUEUE_VIEW,
    queue,
    period = DEFAULT_WORKQUEUE_PERIOD,
    sort,
    page,
  }: { view?: string; queue: string; period?: string; sort?: SortSpec; page?: number },
): string {
  const params = new URLSearchParams({
    ...(view === HOME_QUEUE_VIEW ? {} : { view }),
    queue,
    ...(period === DEFAULT_WORKQUEUE_PERIOD ? {} : { period }),
    ...(sort ? { sort: queueSortParam(sort) } : {}),
    ...(page ? { page: String(page) } : {}),
  });
  return `${base}?${params}`;
}
