import type { Criteria } from "@crm/core/records";
import { queueBasis, type WorkQueue, type WorkQueueEntry } from "@crm/core/work-queues/types";
import type { MessageKey } from "@/i18n/catalogs";

type Basis = Pick<WorkQueue, "module" | "viewId" | "criteria">;

const LAST_WEEK = { token: "PERIOD", name: "PREVIOUS_WEEK" } as const;
const NEXT_WEEK = { token: "RELATIVE", direction: "next", count: 1, unit: "weeks" } as const;
const OPEN_DEAL: Criteria = {
  field: "Stage",
  comparator: "equal",
  value: { token: "CATEGORY", name: "Open" },
};
const CLOSES_NEXT_WEEK: Criteria = { field: "Closing_Date", comparator: "equal", value: NEXT_WEEK };
/** No field holds the time of the last activity, so the last change of the record stands for it. */
const UNTOUCHED: Criteria = {
  field: "Modified_Time",
  comparator: "not_equal",
  value: { token: "WITHIN", direction: "last", count: 1, unit: "weeks" },
};
const all = (...group: Criteria[]): Criteria => ({ groupOperator: "and", group });

/** Queues offered to add with one click; an added one is an ordinary queue of its maker. */
export const suggestedQueues = [
  {
    id: "missed-leads",
    nameKey: "modules.workqueue.suggested.missedLeads",
    basis: {
      module: "Leads",
      criteria: all(
        { field: "Created_Time", comparator: "equal", value: LAST_WEEK },
        {
          groupOperator: "or",
          group: [
            { field: "Lead_Status", comparator: "is_empty", value: null },
            { field: "Lead_Status", comparator: "equal", value: "Not Contacted" },
          ],
        },
      ),
    },
  },
  {
    id: "quiet-contacts",
    nameKey: "modules.workqueue.suggested.quietContacts",
    basis: { module: "Contacts", criteria: UNTOUCHED },
  },
  {
    id: "untouched-deals",
    nameKey: "modules.workqueue.suggested.untouchedDeals",
    basis: { module: "Deals", criteria: all(OPEN_DEAL, UNTOUCHED) },
  },
  {
    id: "closing-deals",
    nameKey: "modules.workqueue.suggested.closingDeals",
    basis: { module: "Deals", criteria: all(OPEN_DEAL, CLOSES_NEXT_WEEK) },
  },
  {
    id: "new-deals",
    nameKey: "modules.workqueue.suggested.newDeals",
    basis: {
      module: "Deals",
      criteria: all(OPEN_DEAL, CLOSES_NEXT_WEEK, {
        field: "Type",
        comparator: "equal",
        value: "New Business",
      }),
    },
  },
  {
    id: "tasks",
    nameKey: "modules.workqueue.suggested.tasks",
    basis: { module: "Tasks", viewId: "my-open-tasks" },
  },
  {
    id: "calls",
    nameKey: "modules.workqueue.suggested.calls",
    basis: { module: "Calls", viewId: "my-scheduled-calls" },
  },
  {
    id: "meetings",
    nameKey: "modules.workqueue.suggested.meetings",
    basis: { module: "Events", viewId: "my-upcoming-meetings" },
  },
] as const satisfies readonly { id: string; nameKey: MessageKey; basis: Basis }[];

export type SuggestedQueue = (typeof suggestedQueues)[number];

export const suggestedAsQueue = (suggested: SuggestedQueue, name: string): WorkQueue => ({
  id: crypto.randomUUID(),
  name,
  ...suggested.basis,
  owner: "me",
});

// The server hands keys back in another order.
const signature = (value: unknown): string =>
  JSON.stringify(value, (_, part) =>
    part && typeof part === "object" && !Array.isArray(part)
      ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)))
      : part,
  );

export const isSuggestedAdded = (
  suggested: SuggestedQueue,
  entries: readonly WorkQueueEntry[],
): boolean => {
  const wanted = signature(queueBasis(suggestedAsQueue(suggested, "")));
  return entries.some((entry) => !("ready" in entry) && signature(queueBasis(entry)) === wanted);
};
