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

export const PAGE_SIZE = 10;
export const queueDefinitions = [
  {
    id: "tasks",
    section: "My Open Activity",
    label: "Tasks",
    module: "Tasks",
    view: "my-today-overdue-tasks",
    linkField: "Subject",
    columns: ["Subject", "Due_Date", "Status", "Priority", "What_Id", "Who_Id"],
  },
  {
    id: "meetings",
    section: "My Open Activity",
    label: "Meetings",
    module: "Events",
    view: "all-meetings",
    linkField: "Event_Title",
  },
  {
    id: "calls",
    section: "My Open Activity",
    label: "Calls",
    module: "Calls",
    view: "my-calls",
    linkField: "Subject",
  },
  {
    id: "leads",
    section: "Leads",
    label: "My Leads",
    module: "Leads",
    view: "my-leads",
    linkField: "Full_Name",
  },
  {
    id: "recent-leads",
    section: "Leads",
    label: "Leads assigned in the last 3 hours",
    module: "Leads",
    view: "my-leads",
    linkField: "Full_Name",
  },
  {
    id: "contacts",
    section: "Contacts",
    label: "My Contacts",
    module: "Contacts",
    view: "my-contacts",
    linkField: "Full_Name",
  },
  {
    id: "recent-contacts",
    section: "Contacts",
    label: "Contacts assigned in the last 3 hours",
    module: "Contacts",
    view: "my-contacts",
    linkField: "Full_Name",
  },
  {
    id: "deals",
    section: "Deals",
    label: "My Deals",
    module: "Deals",
    view: "my-deals",
    linkField: "Deal_Name",
  },
  {
    id: "closing-deals",
    section: "Deals",
    label: "Deals Closing This Month",
    module: "Deals",
    view: "my-deals-closing-this-month",
    linkField: "Deal_Name",
  },
  {
    id: "campaigns",
    section: "Campaigns",
    label: "My Active Campaigns",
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

/** Existing service reads keep this page GET-only, including refresh and paging. */
export async function loadQueues(
  service: RecordService,
  history: RecordHistoryService,
  page: number,
  now = new Date(),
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
      const filters: Criteria =
        queue.id === "meetings" || queue.id === "calls"
          ? {
              groupOperator: "and",
              group: [
                owner,
                {
                  field: queue.id === "meetings" ? "Start_DateTime" : "Call_Start_Time",
                  comparator: "less_equal",
                  value: { token: "TODAYANDOVERDUE" },
                },
                queue.id === "meetings"
                  ? {
                      // Meetings have no cancellation field in the exported metadata.
                      field: "End_DateTime",
                      comparator: "greater_than",
                      value: { token: "CURRENTTIME" },
                    }
                  : {
                      groupOperator: "or",
                      group: [
                        { field: "Outgoing_Call_Status", comparator: "equal", value: "Scheduled" },
                        { field: "Outgoing_Call_Status", comparator: "equal", value: "Overdue" },
                      ],
                    },
              ],
            }
          : owner;
      const query = { viewId: view.id, page, perPage: PAGE_SIZE, filters };
      const { result, count } =
        queue.id === "recent-leads" || queue.id === "recent-contacts"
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
