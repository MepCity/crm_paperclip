import type { ViewSharing } from "../records/custom-views";

/** Everyone's own "My Workqueue"; it exists before anything is stored for it. */
export const HOME_QUEUE_VIEW = "home";
/** The documented limit of the reference. */
export const MAX_QUEUES = 15;
export const MAX_QUEUE_VIEWS = 50;
export const MAX_QUEUE_NAME = 100;

/** A queue somebody made: a module and one of its list views, read with the viewer's own rights. */
export interface WorkQueue {
  id: string;
  name: string;
  module: string;
  viewId: string;
}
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
}

export const entryId = (entry: WorkQueueEntry): string =>
  "ready" in entry ? entry.ready : entry.id;
export const queueKey = (viewId: string, queueId: string): string => `${viewId}/${queueId}`;
