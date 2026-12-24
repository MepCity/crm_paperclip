import { isAppError } from "@crm/core/errors";
import type {
  Criteria,
  FieldDefinition,
  ListQuery,
  ListResult,
  ModuleApiName,
  RecordData,
  RecordHistoryService,
  RecordService,
  SortSpec,
} from "@crm/core/records";
import { english } from "@/i18n/catalogs";
import { DEFAULT_WORKQUEUE_PERIOD, periodDays, periodInstants, type QueuePeriod } from "./periods";
import { queueSort } from "./sort";

export const PAGE_SIZE = 10;

export interface LoadQueueOptions {
  period?: QueuePeriod;
  /** The reader's zone: their own, else the organization's. */
  timeZone?: string;
  /** Replaces the order of the queue's view; ignored unless it is one of the columns. */
  sort?: SortSpec;
  /** Rows of a page of an activity queue, at most 100. */
  perPage?: number;
  /** The queues to count; all of them when absent. */
  shown?: readonly QueueId[];
}
export const queueDefinitions = [
  {
    id: "tasks",
    section: "My Open Activity",
    label: english.metadata.modules.Tasks.plural,
    module: "Tasks",
    view: "my-open-tasks",
    linkField: "Subject",
  },
  {
    id: "meetings",
    section: "My Open Activity",
    label: english.metadata.modules.Meetings.plural,
    module: "Events",
    view: "all-meetings",
    linkField: "Event_Title",
  },
  {
    id: "calls",
    section: "My Open Activity",
    label: english.metadata.modules.Calls.plural,
    module: "Calls",
    view: "my-calls",
    linkField: "Subject",
  },
  {
    id: "appointments",
    section: "My Open Activity",
    label: english.shell.appointments,
    module: "Appointments__s",
    view: "all-appointments",
    linkField: "Appointment_Name",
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
const ACTIVITY_QUEUES = new Set<QueueId>(["tasks", "meetings", "calls", "appointments"]);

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
  period: QueuePeriod,
  now: Date,
  timeZone: string,
  sort: { sort?: SortSpec },
  perPage: number,
): Promise<{ result: ListResult; count: number }> {
  const bounds = periodInstants(period, now, timeZone);
  const empty = (): { result: ListResult; count: number } => ({
    count: 0,
    result: {
      records: [],
      page,
      perPage,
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
      perPage,
      ...sort,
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
  } else if (queue.id === "appointments") {
    const open = period === "overdue" ? ["Overdue"] : ["Scheduled", "Overdue"];
    filters = {
      groupOperator: "and",
      group: [
        owner,
        candidateDays("Appointment_Start_Time", bounds.from, bounds.before),
        {
          groupOperator: "or",
          group: open.map((value) => ({ field: "Status", comparator: "equal", value }) as const),
        },
      ],
    };
    startOf = (record) => Date.parse(String(record.fields.Appointment_Start_Time));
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
      ...sort,
      filters,
    });
    for (const record of scan.records) {
      const start = startOf(record);
      if (start >= bounds.from && start < bounds.before) matched.push(record);
    }
  } while (scan.moreRecords);
  const first = (page - 1) * perPage;
  return {
    count: matched.length,
    result: {
      ...scan,
      records: matched.slice(first, first + perPage),
      page,
      perPage,
      moreRecords: matched.length > first + perPage,
    },
  };
}

type QueueDefinition = (typeof queueDefinitions)[number];

/** A queue is a module plus one of its stored views; its columns are the view's. */
type ModuleBundle = Promise<
  [Awaited<ReturnType<RecordService["getModule"]>>, Awaited<ReturnType<RecordService["listViews"]>>]
>;

async function queueView(
  service: RecordService,
  queue: QueueDefinition,
  bundles?: Map<string, ModuleBundle>,
) {
  let bundle = bundles?.get(queue.module);
  if (!bundle) {
    bundle = Promise.all([service.getModule(queue.module), service.listViews(queue.module)]);
    bundles?.set(queue.module, bundle);
  }
  const [metadata, views] = await bundle;
  const view = views.find((view) => view.id === queue.view);
  if (!view) throw new Error(`Queue view is unavailable: ${queue.view}`);
  return { metadata, view };
}

/** Keep ownership explicit even when the selected view already supplies it. */
const OWNER: Criteria = { field: "Owner", comparator: "equal", value: { token: "CURRENTUSER" } };

async function readQueue(
  service: RecordService,
  history: RecordHistoryService,
  queue: QueueDefinition,
  viewId: string,
  page: number,
  now: Date,
  {
    period = DEFAULT_WORKQUEUE_PERIOD,
    timeZone = "UTC",
    perPage = PAGE_SIZE,
    ...options
  }: LoadQueueOptions,
  countOnly = false,
): Promise<{ result: ListResult | null; count: number }> {
  const sort = options.sort ? { sort: options.sort } : {};
  const query = { viewId, page, perPage: PAGE_SIZE, filters: OWNER, ...sort };
  if (ACTIVITY_QUEUES.has(queue.id))
    return loadActivityQueue(
      service,
      queue,
      viewId,
      page,
      OWNER,
      period,
      now,
      timeZone,
      sort,
      perPage,
    );
  if (queue.id === "recent-leads" || queue.id === "recent-contacts")
    return loadRecentlyAssigned(service, history, queue.module, query, now);
  if (countOnly) return { result: null, count: await service.count(queue.module, query) };
  return {
    result: await service.list(queue.module, query),
    count: await service.count(queue.module, query),
  };
}

/** The one queue the reader opened: its rows, columns and count. Existing reads keep it GET-only. */
export async function loadQueue(
  service: RecordService,
  history: RecordHistoryService,
  id: QueueId,
  page: number,
  now = new Date(),
  options: LoadQueueOptions = {},
  bundles?: Map<string, ModuleBundle>,
): Promise<QueueData> {
  const queue = queueDefinitions.find((definition) => definition.id === id);
  if (!queue) throw new Error(`Unknown queue: ${id}`);
  const { metadata, view } = await queueView(service, queue, bundles);
  const columns = view.columns.flatMap((name) => {
    const field = metadata.fields.find((field) => field.apiName === name);
    return field ? [field] : [];
  });
  const { sort, ...rest } = options;
  const { result, count } = await readQueue(service, history, queue, view.id, page, now, {
    ...rest,
    ...queueSort(sort, columns),
  });
  if (!result) throw new Error("Queue rows are unavailable.");
  return { id: queue.id, columns, result, count };
}

/**
 * The count of every queue, each on its own: a queue the reader may not open (no module access)
 * is null and the others still count.
 */
export async function loadQueueCounts(
  service: RecordService,
  history: RecordHistoryService,
  now = new Date(),
  options: LoadQueueOptions = {},
  /** A queue whose rows are read anyway brings its own count. */
  except?: QueueId,
): Promise<Partial<Record<QueueId, number | null>>> {
  const bundles = new Map<string, ModuleBundle>();
  const { shown, sort: _order, ...rest } = options;
  const counted = queueDefinitions.filter(
    (queue) => queue.id !== except && (!shown || shown.includes(queue.id)),
  );
  const entries = await Promise.all(
    counted.map(async (queue) => {
      try {
        const { view } = await queueView(service, queue, bundles);
        const { count } = await readQueue(service, history, queue, view.id, 1, now, rest, true);
        return [queue.id, count] as const;
      } catch (error) {
        if (isAppError(error) && (error.code === "forbidden" || error.code === "not_found"))
          return [queue.id, null] as const;
        throw error;
      }
    }),
  );
  return Object.fromEntries(entries);
}

/** The screen: the opened queue, null when the reader may not open it, and the count of each. */
export async function loadWorkqueue(
  service: RecordService,
  history: RecordHistoryService,
  selected: QueueId,
  page: number,
  now = new Date(),
  options: LoadQueueOptions = {},
): Promise<{ opened: QueueData | null; counts: Partial<Record<QueueId, number | null>> }> {
  const [others, opened] = await Promise.all([
    loadQueueCounts(service, history, now, options, selected),
    loadQueue(service, history, selected, page, now, options).catch((error: unknown) => {
      if (isAppError(error) && error.code === "forbidden") return null;
      throw error;
    }),
  ]);
  return { opened, counts: { ...others, [selected]: opened?.count ?? null } };
}

/** Every queue at once (tests and tools); the page loads one queue and the counts. */
export async function loadQueues(
  service: RecordService,
  history: RecordHistoryService,
  page: number,
  now = new Date(),
  options: LoadQueueOptions = {},
): Promise<QueueData[]> {
  const bundles = new Map<string, ModuleBundle>();
  return Promise.all(
    queueDefinitions.map((queue) =>
      loadQueue(service, history, queue.id, page, now, options, bundles),
    ),
  );
}
