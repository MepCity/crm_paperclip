import type { Criteria } from "../records/contract";
import type { ViewSharing } from "../records/custom-views";

/** Everyone's own "My Workqueue"; it exists before anything is stored for it. */
export const HOME_QUEUE_VIEW = "home";
/** The documented limit of the reference. */
export const MAX_QUEUES = 15;
export const MAX_QUEUE_VIEWS = 50;
export const MAX_QUEUE_NAME = 100;

export const MAX_QUEUE_CRITERIA = 25;
export const MAX_QUEUE_SPAN = 999;
export const QUEUE_DATE_COMPARATORS = ["in_last", "due_in"] as const;
export const QUEUE_DATE_UNITS = ["hours", "days", "weeks"] as const;
/** One list, or queues under the name of their module; each person's own choice. */
export const QUEUE_LAYOUTS = ["category", "list"] as const;
export type QueueLayoutType = (typeof QUEUE_LAYOUTS)[number];

/** "Created Time in the last 3 days", "Closing Date due in 2 weeks". */
export interface QueueDate {
  field: string;
  comparator: (typeof QUEUE_DATE_COMPARATORS)[number];
  count: number;
  unit: (typeof QUEUE_DATE_UNITS)[number];
}

/**
 * A queue somebody made: a module and exactly one basis (a list view, a date field or criteria),
 * read with the viewer's own rights.
 */
export interface WorkQueue {
  id: string;
  name: string;
  module: string;
  viewId?: string;
  date?: QueueDate;
  criteria?: Criteria;
  /**
   * Whose records it shows: of whoever looks, or of one user. Everybody's when absent, as in the
   * queues made before the choice existed.
   */
  owner?: "me" | { userId: string };
}
/** What decides the records of a queue; its name does not. */
export const queueBasis = ({ module, viewId, date, criteria, owner }: WorkQueue) => ({
  module,
  viewId: viewId ?? null,
  date: date ?? null,
  criteria: criteria ?? null,
  owner: owner ?? null,
});
/** The home view also places the ready-made queues, by their fixed names. */
export type WorkQueueEntry = { ready: string } | WorkQueue;

export interface WorkQueueViewInput {
  name: string;
  sharing: ViewSharing;
  /** In the order they are shown. */
  queues: readonly WorkQueueEntry[];
}

export interface WorkQueueView extends WorkQueueViewInput {
  /** `home` for the person's own "My Workqueue". */
  id: string;
  /** 0 while nothing is stored. */
  revision: number;
  createdBy: string;
  /** Whether the viewer may change, share and delete it. */
  editable: boolean;
}

export interface WorkQueuePreferences {
  currentView: string | null;
  currentQueue: string | null;
  viewOrder: readonly string[];
  hiddenViews: readonly string[];
  /** `queueKey` values: hiding is each person's own, also in a shared view. */
  hiddenQueues: readonly string[];
  layout: QueueLayoutType;
}

export const entryId = (entry: WorkQueueEntry): string =>
  "ready" in entry ? entry.ready : entry.id;
export const queueKey = (viewId: string, queueId: string): string => `${viewId}/${queueId}`;

/** The conditions of a queue besides its list view; undefined when the view says it all. */
export function queueFilters({ date, criteria, owner }: WorkQueue): Criteria | undefined {
  const group: Criteria[] = [
    ...(date
      ? [
          {
            field: date.field,
            comparator: "equal" as const,
            value: {
              token: "WITHIN" as const,
              direction: date.comparator === "in_last" ? ("last" as const) : ("next" as const),
              count: date.count,
              unit: date.unit,
            },
          },
        ]
      : []),
    ...(criteria ? [criteria] : []),
    ...(owner
      ? [
          {
            field: "Owner",
            comparator: "equal" as const,
            value: owner === "me" ? { token: "CURRENTUSER" as const } : owner.userId,
          },
        ]
      : []),
  ];
  return group.length > 1 ? { groupOperator: "and", group } : group[0];
}

/** A queue view for people who only read it: what its queues filter by may name hidden fields. */
export const readableQueueView = (view: WorkQueueView): WorkQueueView =>
  view.editable
    ? view
    : {
        ...view,
        queues: view.queues.map((entry) =>
          "ready" in entry ? entry : { id: entry.id, name: entry.name, module: entry.module },
        ),
      };
