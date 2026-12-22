import type {
  Criteria,
  FieldDefinition,
  ListQuery,
  ListResult,
  ModuleApiName,
  RecordData,
  RecordHistoryService,
  RecordService,
} from "@crm/core/records";
import { english } from "@/i18n/catalogs";
import {
  DEFAULT_WORKQUEUE_PERIOD,
  periodDays,
  periodInstants,
  type WorkqueuePeriod,
} from "./periods";

export const PAGE_SIZE = 10;

export interface LoadQueueOptions {
  period?: WorkqueuePeriod;
  /** The reader's zone: their own, else the organization's. */
  timeZone?: string;
}
export const queueDefinitions = [
  {
    id: "tasks",
    section: "My Open Activity",
    label: english.modules.workqueue.tasks,
    module: "Tasks",
    view: "my-open-tasks",
    linkField: "Subject",
    columns: ["Subject", "Due_Date", "Status", "Priority", "What_Id", "Who_Id"],
  },
  {
    id: "meetings",
    section: "My Open Activity",
    label: english.modules.workqueue.meetings,
    module: "Events",
    view: "all-meetings",
    linkField: "Event_Title",
  },
  {
    id: "calls",
    section: "My Open Activity",
    label: english.modules.workqueue.calls,
    module: "Calls",
    view: "my-calls",
    linkField: "Subject",
  },
  {
    id: "leads",
    section: "Leads",
    label: english.modules.workqueue.myLeads,
    module: "Leads",
    view: "my-leads",
    linkField: "Full_Name",
  },
  {
    id: "recent-leads",
    section: "Leads",
    label: english.modules.workqueue.recentLeads,
    module: "Leads",
    view: "my-leads",
    linkField: "Full_Name",
  },
  {
    id: "contacts",
    section: "Contacts",
    label: english.modules.workqueue.myContacts,
    module: "Contacts",
    view: "my-contacts",
    linkField: "Full_Name",
  },
  {
    id: "recent-contacts",
    section: "Contacts",
    label: english.modules.workqueue.recentContacts,
    module: "Contacts",
    view: "my-contacts",
    linkField: "Full_Name",
  },
  {
    id: "deals",
    section: "Deals",
    label: english.modules.workqueue.myDeals,
    module: "Deals",
    view: "my-deals",
    linkField: "Deal_Name",
  },
  {
    id: "closing-deals",
    section: "Deals",
    label: english.modules.workqueue.closingDeals,
    module: "Deals",
    view: "my-deals-closing-this-month",
    linkField: "Deal_Name",
  },
  {
    id: "campaigns",
    section: "Campaigns",
    label: english.modules.workqueue.myCampaigns,
    module: "Campaigns",
    view: "my-active-campaigns",
    linkField: "Campaign_Name",
  },
] as const satisfies readonly {
  id: string;
  section: string;
  label: string;
  module: ModuleApiName;
  view: string;
  linkField: string;
  columns?: readonly string[];
}[];

export type QueueId = (typeof queueDefinitions)[number]["id"];
export type QueueData = {
  id: QueueId;
  columns: readonly FieldDefinition[];
  result: ListResult;
  count: number;
};

export function isQueueId(value: unknown): value is QueueId {
  return queueDefinitions.some((queue) => queue.id === value);
}

const RECENT_ASSIGNMENT_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const SCAN_PAGE_SIZE = 100;

/**
 * Records that came to the current user in the last three hours. No field stores the assignment
 * time: a record created since then counts, and an older one counts when its history shows an
 * owner change since then. Date criteria compare whole days, so they only narrow the candidates
 * (with a day to spare for the time zone) and the exact time is checked here.
 */
async function loadRecentlyAssigned(
  service: RecordService,
  history: RecordHistoryService,
  module: ModuleApiName,
  query: ListQuery & { filters: Criteria },
  now: Date,
): Promise<{ result: ListResult; count: number }> {
  const cutoff = now.getTime() - RECENT_ASSIGNMENT_MS;
  const from = new Date(cutoff).toISOString();
  const day = new Date(cutoff - 2 * DAY_MS).toISOString().slice(0, 10);
  const since = (value: unknown) => typeof value === "string" && Date.parse(value) >= cutoff;
  const recent: RecordData[] = [];
  let scan: ListResult;
  let page = 1;
  do {
    scan = await service.list(module, {
      ...query,
      page: page++,
      perPage: SCAN_PAGE_SIZE,
      filters: {
        groupOperator: "and",
        group: [query.filters, { field: "Modified_Time", comparator: "greater_than", value: day }],
      },
    });
    for (const record of scan.records) {
      if (since(record.fields.Created_Time)) recent.push(record);
      else if (since(record.fields.Modified_Time)) {
        const { events } = await history.list(module, record.id, { from, perPage: 100 });
        if (events.some((event) => event.changes.some((change) => change.apiName === "Owner")))
          recent.push(record);
      }
    }
  } while (scan.moreRecords);
  const start = (query.page - 1) * query.perPage;
  const records = recent.slice(start, start + query.perPage);
  return {
    count: recent.length,
    result: {
      ...scan,
      records,
      page: query.page,
      perPage: query.perPage,
      moreRecords: recent.length > start + query.perPage,
    },
  };
}

const ACTIVITY_SCAN_PAGE_SIZE = 100;
const ACTIVITY_QUEUES = new Set<QueueId>(["tasks", "meetings", "calls"]);

/**
 * A day criterion only narrows the candidates: whether the engine reads it as a UTC day or a day
 * of the reader, two days to spare on each side cover every zone.
 */
function candidateDays(field: string, from: number, before: number): Criteria {
  const day = (instant: number, shift: number) =>
    new Date(instant + shift * DAY_MS).toISOString().slice(0, 10);
  if (!Number.isFinite(from)) return { field, comparator: "less_than", value: day(before, 2) };
  return { field, comparator: "between", value: [day(from, -2), day(before, 2)] };
}

/**
 * Open tasks, meetings and calls of the chosen period, in the reader's time zone. Date criteria of
 * the record engine compare whole UTC days, so the exact start of the period is checked here and
 * the count is that of the checked rows.
 */
async function loadActivityQueue(
  service: RecordService,
  queue: (typeof queueDefinitions)[number],
  viewId: string,
  page: number,
  owner: Criteria,
  period: WorkqueuePeriod,
  now: Date,
  timeZone: string,
): Promise<{ result: ListResult; count: number }> {
  const bounds = periodInstants(period, now, timeZone);
  const empty = (): { result: ListResult; count: number } => ({
    count: 0,
    result: {
      records: [],
      page,
      perPage: PAGE_SIZE,
      moreRecords: false,
      sort: { field: "id", order: "asc" },
    },
  });
  let filters: Criteria;
  let startOf: (record: RecordData) => number;
  if (queue.id === "tasks") {
    // Due dates are calendar days: compared as days, they are exact in every zone.
    const days = periodDays(period, bounds.today);
    const last = new Date(Date.parse(`${days.before}T00:00:00.000Z`) - DAY_MS)
      .toISOString()
      .slice(0, 10);
    const query = {
      viewId,
      page,
      perPage: PAGE_SIZE,
      filters: {
        groupOperator: "and",
        group: [
          owner,
          days.from === null
            ? { field: "Due_Date", comparator: "less_than", value: days.before }
            : { field: "Due_Date", comparator: "between", value: [days.from, last] },
        ],
      } satisfies Criteria,
    };
    return {
      result: await service.list(queue.module, query),
      count: await service.count(queue.module, query),
    };
  }
  if (queue.id === "meetings") {
    // A meeting is open until it ends; one that is over is never overdue.
    if (period === "overdue") return empty();
    filters = {
      groupOperator: "and",
      group: [
        owner,
        candidateDays("Start_DateTime", bounds.from, bounds.before),
        { field: "End_DateTime", comparator: "greater_than", value: { token: "CURRENTTIME" } },
      ],
    };
    startOf = (record) => Date.parse(String(record.fields.Start_DateTime));
  } else {
    filters = {
      groupOperator: "and",
      group: [
        owner,
        candidateDays("Call_Start_Time", bounds.from, bounds.before),
        {
          groupOperator: "or",
          group: [
            { field: "Outgoing_Call_Status", comparator: "equal", value: "Scheduled" },
            { field: "Outgoing_Call_Status", comparator: "equal", value: "Overdue" },
          ],
        },
      ],
    };
    startOf = (record) => Date.parse(String(record.fields.Call_Start_Time));
  }
  const matched: RecordData[] = [];
  let scan: ListResult;
  let scanPage = 1;
  do {
    scan = await service.list(queue.module, {
      viewId,
      page: scanPage++,
      perPage: ACTIVITY_SCAN_PAGE_SIZE,
      filters,
    });
    for (const record of scan.records) {
      const start = startOf(record);
      if (start >= bounds.from && start < bounds.before) matched.push(record);
    }
  } while (scan.moreRecords);
  const first = (page - 1) * PAGE_SIZE;
  return {
    count: matched.length,
    result: {
      ...scan,
      records: matched.slice(first, first + PAGE_SIZE),
      page,
      perPage: PAGE_SIZE,
      moreRecords: matched.length > first + PAGE_SIZE,
    },
  };
}

/** Existing service reads keep this page GET-only, including refresh and paging. */
export async function loadQueues(
  service: RecordService,
  history: RecordHistoryService,
  page: number,
  now = new Date(),
  { period = DEFAULT_WORKQUEUE_PERIOD, timeZone = "UTC" }: LoadQueueOptions = {},
): Promise<QueueData[]> {
  const modules = [...new Set(queueDefinitions.map((queue) => queue.module))];
  const bundles = new Map(
    await Promise.all(
      modules.map(
        async (module) =>
          [
            module,
            { metadata: await service.getModule(module), views: await service.listViews(module) },
          ] as const,
      ),
    ),
  );
  return Promise.all(
    queueDefinitions.map(async (queue) => {
      const bundle = bundles.get(queue.module);
      if (!bundle) throw new Error("Queue metadata is unavailable.");
      const view = bundle.views.find((view) => view.id === queue.view);
      if (!view) throw new Error(`Queue view is unavailable: ${queue.view}`);
      // Keep ownership explicit even when the selected view already supplies it.
      const owner: Criteria = {
        field: "Owner",
        comparator: "equal",
        value: { token: "CURRENTUSER" },
      };
      const query = { viewId: view.id, page, perPage: PAGE_SIZE, filters: owner };
      const { result, count } = ACTIVITY_QUEUES.has(queue.id)
        ? await loadActivityQueue(service, queue, view.id, page, owner, period, now, timeZone)
        : queue.id === "recent-leads" || queue.id === "recent-contacts"
          ? await loadRecentlyAssigned(service, history, queue.module, query, now)
          : {
              result: await service.list(queue.module, query),
              count: await service.count(queue.module, query),
            };
      const names = "columns" in queue ? queue.columns : view.columns;
      const columns = names.flatMap((name) => {
        const field = bundle.metadata.fields.find((field) => field.apiName === name);
        return field ? [field] : [];
      });
      return { id: queue.id, columns, result, count };
    }),
  );
}
