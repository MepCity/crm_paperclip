import type {
  DashboardComponent,
  DashboardInput,
  DashboardPeriodName,
  DashboardQuery,
} from "@crm/core/dashboards";
import {
  CALENDAR_FISCAL_YEAR,
  type FiscalYearSettings,
  fiscalSpanOf,
  shiftFiscalSpan,
} from "@crm/core/format";
import { MANAGER_HOME_DASHBOARD } from "@crm/core/home-pages/model";
import type { Criteria, CriteriaValue } from "@crm/core/records";

export const ORG_OVERVIEW_ID = "org-overview";

const equal = (field: string, value: CriteriaValue): Criteria => ({
  field,
  comparator: "equal",
  value,
});
/** Stages carry a category, so renamed or added stages keep counting. */
const stage = (name: string) => equal("Stage", { token: "CATEGORY", name });
const leads: DashboardQuery = {
  module: "Leads",
  criteria: null,
  measure: { function: "count" },
  dateField: "Created_Time",
};
const deals: DashboardQuery = { ...leads, module: "Deals" };
const won: DashboardQuery = { ...deals, criteria: stage("Closed Won"), dateField: "Closing_Date" };
const amount = { function: "sum", field: "Amount" } as const;
const row = (title: string, query: DashboardQuery) => ({ ...query, title });
const component = (
  id: string,
  type: DashboardComponent["type"],
  query: DashboardQuery,
  extra: Partial<DashboardComponent>,
): DashboardComponent => ({
  id,
  type,
  // Shown from the message catalog; see `componentTitle`.
  title: id,
  reportId: null,
  grouping: null,
  order: "group",
  limit: null,
  period: null,
  compare: false,
  target: null,
  rows: [],
  width: 3,
  height: 2,
  ...query,
  ...extra,
});

const LEADS_THIS_MONTH = component("leadsThisMonth", "kpi", leads, {
  period: "this_month",
  compare: true,
});
const REVENUE_THIS_MONTH = component(
  "revenueThisMonth",
  "kpi",
  { ...won, measure: amount },
  { period: "this_month", compare: true },
);
const DEALS_IN_PIPELINE = component(
  "dealsInPipeline",
  "kpi",
  { ...deals, criteria: stage("Open") },
  {},
);
/** Lines of the monthly tables of sales. */
const PERFORMANCE = [
  row("leadsCreated", leads),
  row("dealsCreated", deals),
  row("dealsWon", won),
  row("revenueWon", { ...won, measure: amount }),
  row("openAmount", {
    ...deals,
    criteria: stage("Open"),
    measure: amount,
    dateField: "Closing_Date",
  }),
];
const ready = (name: string, components: readonly DashboardComponent[]): DashboardInput => ({
  name,
  description: "",
  folder: "",
  access: "everyone",
  sharedUsers: [],
  sharedRoles: [],
  period: null,
  components,
});

/**
 * The first dashboard every organization starts with. Its numbers come from records like any other
 * dashboard's; the goals are examples to be changed. Stored for an organization once somebody
 * who manages dashboards changes it.
 */
export const ORG_OVERVIEW: DashboardInput = ready("Org Overview", [
  LEADS_THIS_MONTH,
  REVENUE_THIS_MONTH,
  DEALS_IN_PIPELINE,
  component(
    "accountsThisMonth",
    "kpi",
    { ...leads, module: "Accounts" },
    { period: "this_month", compare: true },
  ),
  component("leadTargetYear", "target", leads, {
    period: "this_year",
    target: 1000,
    width: 4,
  }),
  component(
    "revenueTargetYear",
    "target",
    { ...won, measure: amount },
    { period: "this_year", target: 10_000, style: "bar", width: 8 },
  ),
  component("performanceMonitor", "monitor", leads, {
    period: "last_3_months",
    width: 5,
    rows: PERFORMANCE,
  }),
  component("leadsBySource", "donut", leads, {
    grouping: { field: "Lead_Source", direction: "asc" },
    width: 4,
  }),
  component(
    "prolificReps",
    "table",
    { ...won, measure: amount },
    {
      grouping: { field: "Owner", direction: "asc" },
      period: "this_year",
      order: "value_desc",
      limit: 5,
    },
  ),
]);

/** Open deals by stage; also a component of home pages. */
export const PIPELINE: DashboardComponent = component(
  "openDealsByStage",
  "column",
  { ...deals, criteria: stage("Open") },
  { grouping: { field: "Stage", direction: "asc" } },
);

const by = (field: string) => ({ field, direction: "asc" }) as const;
/** The highest numbers first, as a table. */
const ranking = (field: string, limit: number): Partial<DashboardComponent> => ({
  grouping: by(field),
  order: "value_desc",
  limit,
  height: 4,
});
const compared = (period: DashboardPeriodName): Partial<DashboardComponent> => ({
  period,
  compare: true,
});
const junk = equal("Lead_Status", "Junk Lead");

/** Leads of a year, those that became contacts, and those whose contact bought something. */
const SALES_FUNNEL = component("salesFunnel", "conversion", leads, {
  style: "standard",
  period: "this_year",
  grouping: by("Lead_Source"),
  conversion: {
    first: "leadsCreated",
    stages: [
      {
        name: "convertedToContacts",
        path: [{ module: "Contacts", field: "Converted_Contact", direction: "to" }],
        criteria: null,
      },
      {
        name: "customers",
        path: [
          { module: "Contacts", field: "Converted_Contact", direction: "to" },
          { module: "Deals", field: "Contact_Name", direction: "from" },
        ],
        criteria: stage("Closed Won"),
      },
    ],
  },
  width: 5,
  height: 6,
});
const LEAD_ANALYTICS = ready("Lead Analytics", [
  component("leadsToday", "kpi", leads, compared("today")),
  component("leadsThisWeek", "kpi", leads, compared("this_week")),
  component("topLeadSources", "table", leads, {
    ...ranking("Lead_Source", 10),
    period: "this_year",
  }),
  component("topLeadOwners", "table", leads, { ...ranking("Owner", 5), ...compared("this_year") }),
  component(
    "junkLeadsBySource",
    "table",
    { ...leads, criteria: junk },
    { ...ranking("Lead_Source", 5), period: "this_year", width: 6 },
  ),
  component("leadsByIndustry", "donut", leads, {
    grouping: { field: "Industry", direction: "desc" },
    period: "this_month",
    width: 6,
    height: 5,
  }),
  component("monthlyLeads", "column", leads, {
    grouping: { ...by("Created_Time"), unit: "month" },
    width: 7,
    height: 3,
  }),
  SALES_FUNNEL,
]);

const wonByCreation: DashboardQuery = { ...won, measure: amount, dateField: "Created_Time" };
const openAmount: DashboardQuery = { ...deals, criteria: stage("Open"), measure: amount };
const DEAL_INSIGHTS = ready("Deal Insights", [
  REVENUE_THIS_MONTH,
  component("dealsCreated", "kpi", deals, compared("this_month")),
  DEALS_IN_PIPELINE,
  component(
    "lostRevenue",
    "kpi",
    { ...won, criteria: stage("Closed Lost"), measure: amount },
    compared("this_month"),
  ),
  component("revenueByUsers", "table", wonByCreation, {
    ...ranking("Owner", 20),
    ...compared("this_year"),
  }),
  component("dealsByStages", "funnel", deals, { grouping: by("Stage"), width: 5, height: 4 }),
  component("openAmountByUsers", "table", openAmount, {
    ...ranking("Owner", 20),
    ...compared("this_year"),
    width: 4,
  }),
  component(
    "amountByStage",
    "column",
    { ...deals, measure: amount },
    { grouping: by("Stage"), width: 12, height: 4 },
  ),
  component(
    "amountByLeadSource",
    "column",
    { ...deals, measure: amount },
    { grouping: by("Lead_Source"), width: 12, height: 5 },
  ),
]);

const campaigns: DashboardQuery = { ...leads, module: "Campaigns" };
const campaignSum = (field: string): DashboardQuery => ({
  ...campaigns,
  measure: { function: "sum", field },
});
const MARKETING_METRICS = ready("Marketing Metrics", [
  component("totalCampaigns", "kpi", campaigns, compared("this_year")),
  component("actualCost", "kpi", campaignSum("Actual_Cost"), compared("this_year")),
  component("budgetedCost", "kpi", campaignSum("Budgeted_Cost"), compared("this_year")),
  component("expectedRevenue", "kpi", campaignSum("Expected_Revenue"), compared("this_year")),
  component("campaignsByType", "column", campaigns, {
    grouping: by("Campaign_Name"),
    breakdown: by("Type"),
    width: 6,
    height: 5,
  }),
  component("campaignsByLeads", "column", leads, {
    grouping: by("Campaign_Members<Lead.Campaign"),
    // Leads in no campaign are a group of their own.
    related: [{ type: "child", module: "Campaign_Members", link: "Lead", include: "all" }],
    width: 6,
    height: 5,
  }),
  component(
    "campaignsByRevenue",
    "table",
    {
      ...deals,
      measure: amount,
      criteria: { field: "Campaign_Source", comparator: "is_not_empty", value: null },
    },
    { grouping: by("Campaign_Source"), width: 6, height: 5 },
  ),
]);

const tasks: DashboardQuery = { ...leads, module: "Tasks" };
const calls: DashboardQuery = { ...leads, module: "Calls", dateField: "Call_Start_Time" };
const completed = equal("Status", "Completed");
const notCompleted: Criteria = { field: "Status", comparator: "not_equal", value: "Completed" };
const both = (...group: Criteria[]): Criteria => ({ groupOperator: "and", group });
const OPEN_TASKS = component("openTasks", "kpi", { ...tasks, criteria: notCompleted }, {});
const TASKS_COMPLETED = component(
  "tasksCompleted",
  "kpi",
  { ...tasks, dateField: "Closed_Time" },
  compared("this_month"),
);
const ACTIVITY_STATS = ready("Activity Stats", [
  OPEN_TASKS,
  TASKS_COMPLETED,
  component("callsThisWeek", "kpi", calls, { period: "this_week" }),
  component(
    "meetingsThisMonth",
    "kpi",
    { ...leads, module: "Events", dateField: "Start_DateTime" },
    { period: "this_month" },
  ),
  component(
    "tasksOverdue",
    "kpi",
    {
      ...tasks,
      criteria: both(equal("Due_Date", { token: "PERIOD", name: "TILL_YESTERDAY" }), notCompleted),
    },
    {},
  ),
  component("callsByPurpose", "column", calls, {
    grouping: by("Call_Purpose"),
    width: 9,
    height: 5,
  }),
  component(
    "tasksByUsers",
    "table",
    { ...tasks, criteria: completed },
    { ...ranking("Owner", 20), period: "this_year", height: 3 },
  ),
  component(
    "callsToday",
    "kpi",
    { ...calls, criteria: equal("Owner", { token: "CURRENTUSER" }) },
    { period: "today" },
  ),
]);

/** Which days of the last thirty differ from the ones before them. */
const trend = (id: string, query: DashboardQuery) =>
  component(id, "anomaly", query, {
    grouping: { ...by(query.dateField), unit: "day" },
    period: "last_30_days",
    filter: { fields: ["Owner", query.dateField], criteria: null },
    width: 12,
    height: 4,
  });
const SALES_TREND = ready("Sales Trend", [
  trend("leadsCreatedTrend", leads),
  trend("leadsConvertedTrend", {
    ...leads,
    criteria: equal("Converted__s", true),
    dateField: "Converted_Date_Time",
  }),
  trend("contactsCreatedTrend", { ...leads, module: "Contacts" }),
  trend("dealsCreatedTrend", deals),
  trend("dealsClosedByCount", won),
  trend("dealsClosedByAmount", { ...won, measure: amount }),
]);

const callsOf = (type: string, ...rest: Criteria[]): DashboardQuery => {
  const kind = equal("Call_Type", type);
  return { ...calls, criteria: rest.length ? both(...rest, kind) : kind };
};
const seconds = (comparator: "equal" | "greater_than"): Criteria => ({
  field: "Call_Duration_in_seconds",
  comparator,
  value: 0,
});
const SALES_FOLLOWUP_TREND = ready("Sales Followup Trend", [
  trend("tasksClosedTrend", { ...tasks, criteria: completed, dateField: "Closed_Time" }),
  trend("meetingsCreatedTrend", { ...leads, module: "Events" }),
  trend("callsReceivedTrend", callsOf("Inbound")),
  trend("callsUnattendedTrend", callsOf("Outbound", seconds("equal"))),
  trend("callsMissedTrend", callsOf("Missed")),
  trend("callsAttendedTrend", callsOf("Outbound", seconds("greater_than"))),
  trend("notesCreatedTrend", { ...leads, module: "Notes" }),
  // Sent, bounced and opened e-mails need a mailbox, which nobody can connect yet.
  ...["emailsSentTrend", "emailsBouncedTrend", "emailsOpenedTrend"].map((id) => ({
    ...trend(id, leads),
    pending: true as const,
  })),
]);

/** In the order of the chooser. */
export const READY_DASHBOARDS = [
  { id: ORG_OVERVIEW_ID, input: ORG_OVERVIEW },
  { id: "lead-analytics", input: LEAD_ANALYTICS },
  { id: "deal-insights", input: DEAL_INSIGHTS },
  { id: "marketing-metrics", input: MARKETING_METRICS },
  { id: "activity-stats", input: ACTIVITY_STATS },
  { id: "sales-trend", input: SALES_TREND },
  { id: "sales-followup-trend", input: SALES_FOLLOWUP_TREND },
] as const satisfies readonly { id: string; input: DashboardInput }[];
export type ReadyDashboardId = (typeof READY_DASHBOARDS)[number]["id"];
export const isReadyDashboard = (id: string) => READY_DASHBOARDS.some((item) => item.id === id);

const sized = (
  item: DashboardComponent,
  width: number,
  height: number,
  extra: Partial<DashboardComponent> = {},
): DashboardComponent => ({ ...item, width, height, ...extra });
/** Two groupings against each other. */
const map = (
  id: string,
  query: DashboardQuery,
  rows: DashboardComponent["grouping"],
  columns: NonNullable<DashboardComponent["breakdown"]>,
) => component(id, "heatmap", query, { grouping: rows, breakdown: columns, width: 6, height: 4 });
const monthly = (field: string) => ({ ...by(field), unit: "month" }) as const;
const chart = (
  id: string,
  type: DashboardComponent["type"],
  query: DashboardQuery,
  field: string,
) => component(id, type, query, { grouping: by(field), width: 6, height: 4 });
const accounts: DashboardQuery = { ...leads, module: "Accounts" };
/** Nobody has called, met or written to them. */
const untouched: Criteria = { field: "Last_Activity_Time", comparator: "is_empty", value: null };
const allAmount: DashboardQuery = { ...deals, measure: amount };
const LAST_SIX_MONTHS = component("salesLastSixMonths", "monitor", leads, {
  period: "last_6_months",
  rows: PERFORMANCE,
  width: 6,
  height: 4,
});
const LEADS_BY_SOURCE_MONTHLY = map(
  "monthlyLeadsBySource",
  leads,
  by("Lead_Source"),
  monthly("Created_Time"),
);
const OPEN_BY_CLOSING = map(
  "openAmountByClosing",
  { ...openAmount, dateField: "Closing_Date" },
  by("Owner"),
  monthly("Closing_Date"),
);
const MONTHLY_REVENUE = map(
  "monthlyRevenueByUsers",
  { ...won, measure: amount },
  by("Owner"),
  monthly("Closing_Date"),
);
const STAGE_AMOUNT = map("stageAmountByUsers", allAmount, by("Owner"), by("Stage"));

type Placed = readonly [id: string, width: number, height: number];
/** Components of a dashboard in the sizes the gallery offers them. */
const from = (input: DashboardInput, ...places: readonly Placed[]) =>
  new Map(
    places.flatMap(([id, width, height]) => {
      const item = input.components.find((other) => other.id === id);
      return item ? [[id, sized(item, width, height)] as const] : [];
    }),
  );
const overviewItems = from(
  ORG_OVERVIEW,
  ["accountsThisMonth", 3, 2],
  ["leadTargetYear", 5, 4],
  ["prolificReps", 4, 4],
  ["revenueTargetYear", 6, 3],
  ["leadsBySource", 6, 3],
  ["performanceMonitor", 6, 4],
);
const leadItems = from(
  LEAD_ANALYTICS,
  ["leadsToday", 3, 2],
  ["leadsThisWeek", 3, 2],
  ["topLeadOwners", 3, 2],
  ["topLeadSources", 5, 4],
  ["junkLeadsBySource", 4, 4],
  ["leadsByIndustry", 6, 4],
  ["monthlyLeads", 6, 4],
);
const dealItems = from(
  DEAL_INSIGHTS,
  ["dealsCreated", 3, 2],
  ["revenueByUsers", 5, 4],
  ["openAmountByUsers", 3, 2],
  ["lostRevenue", 3, 2],
  ["dealsByStages", 6, 4],
  ["amountByStage", 6, 4],
);
const activityItems = from(
  ACTIVITY_STATS,
  ["callsThisWeek", 3, 2],
  ["meetingsThisMonth", 3, 2],
  ["tasksOverdue", 3, 2],
  ["tasksByUsers", 4, 4],
  ["callsByPurpose", 6, 4],
);
const marketingItems = from(
  MARKETING_METRICS,
  ["totalCampaigns", 3, 2],
  ["actualCost", 3, 2],
  ["budgetedCost", 3, 2],
  ["expectedRevenue", 3, 2],
  ["campaignsByType", 4, 4],
  ["campaignsByLeads", 4, 4],
  ["campaignsByRevenue", 4, 4],
);
const of = (items: ReadonlyMap<string, DashboardComponent>, id: string): DashboardComponent => {
  const item = items.get(id);
  if (!item) throw new Error(`No ready component ${id}`);
  return item;
};
const PROLIFIC_REPS = of(overviewItems, "prolificReps");

/** Ready components on offer when somebody adds one to a dashboard, by the dashboard they suit. */
export const GALLERY: readonly {
  id: ReadyDashboardId;
  components: readonly DashboardComponent[];
}[] = [
  {
    id: ORG_OVERVIEW_ID,
    components: [
      LEADS_THIS_MONTH,
      REVENUE_THIS_MONTH,
      DEALS_IN_PIPELINE,
      of(overviewItems, "accountsThisMonth"),
      component(
        "invoicesThisMonth",
        "kpi",
        { ...leads, module: "Invoices" },
        { period: "this_month" },
      ),
      of(overviewItems, "leadTargetYear"),
      PROLIFIC_REPS,
      component("quotesThisMonth", "kpi", { ...leads, module: "Quotes" }, { period: "this_month" }),
      of(overviewItems, "revenueTargetYear"),
      of(overviewItems, "leadsBySource"),
      sized(PIPELINE, 6, 4),
      chart("accountsByIndustry", "donut", accounts, "Industry"),
      LEADS_BY_SOURCE_MONTHLY,
      OPEN_BY_CLOSING,
      MONTHLY_REVENUE,
      STAGE_AMOUNT,
      map("monthlyAccountsByIndustry", accounts, by("Industry"), monthly("Created_Time")),
      map("monthlyAccountsByOwner", accounts, by("Owner"), monthly("Created_Time")),
      of(overviewItems, "performanceMonitor"),
      LAST_SIX_MONTHS,
    ],
  },
  {
    id: "lead-analytics",
    components: [
      of(leadItems, "leadsToday"),
      of(leadItems, "leadsThisWeek"),
      LEADS_THIS_MONTH,
      of(leadItems, "topLeadOwners"),
      component("untouchedLeads", "kpi", { ...leads, criteria: untouched }, {}),
      of(leadItems, "topLeadSources"),
      of(leadItems, "junkLeadsBySource"),
      component("junkLeads", "kpi", { ...leads, criteria: junk }, {}),
      of(leadItems, "leadsByIndustry"),
      of(leadItems, "monthlyLeads"),
      chart("leadsByStatus", "bar", leads, "Lead_Status"),
      chart("untouchedLeadsByOwner", "column", { ...leads, criteria: untouched }, "Owner"),
      LEADS_BY_SOURCE_MONTHLY,
      map("leadStatusByOwner", leads, by("Owner"), by("Lead_Status")),
      map("monthlyLeadsByOwner", leads, by("Owner"), monthly("Created_Time")),
      LAST_SIX_MONTHS,
      sized(SALES_FUNNEL, 12, 6),
    ],
  },
  {
    id: "deal-insights",
    components: [
      REVENUE_THIS_MONTH,
      of(dealItems, "dealsCreated"),
      DEALS_IN_PIPELINE,
      sized(PROLIFIC_REPS, 3, 3),
      of(dealItems, "revenueByUsers"),
      component(
        "topDealsWon",
        "table",
        { ...won, measure: amount },
        { ...ranking("Deal_Name", 10), width: 4 },
      ),
      component("openDealsByAmount", "table", openAmount, {
        ...ranking("Deal_Name", 10),
        height: 3,
      }),
      component(
        "biggestLossesYear",
        "table",
        { ...won, criteria: stage("Closed Lost"), measure: amount },
        { ...ranking("Deal_Name", 10), period: "this_year", height: 2 },
      ),
      of(dealItems, "openAmountByUsers"),
      component(
        "untouchedDeals",
        "kpi",
        {
          ...deals,
          criteria: { groupOperator: "and", group: [stage("Open"), untouched] },
        },
        {},
      ),
      of(dealItems, "lostRevenue"),
      of(dealItems, "dealsByStages"),
      chart("dealsByLeadSource", "column", deals, "Lead_Source"),
      of(dealItems, "amountByStage"),
      chart("amountByDealSource", "column", allAmount, "Lead_Source"),
      OPEN_BY_CLOSING,
      MONTHLY_REVENUE,
      STAGE_AMOUNT,
      LAST_SIX_MONTHS,
    ],
  },
  {
    id: "activity-stats",
    components: [
      OPEN_TASKS,
      TASKS_COMPLETED,
      of(activityItems, "callsThisWeek"),
      of(activityItems, "meetingsThisMonth"),
      of(activityItems, "tasksOverdue"),
      sized(map("callPurposeByUsers", calls, by("Call_Purpose"), by("Owner")), 5, 4),
      of(activityItems, "tasksByUsers"),
      component(
        "checkInsThisYear",
        "kpi",
        {
          ...leads,
          module: "Events",
          criteria: { field: "Check_In_Time", comparator: "is_not_empty", value: null },
          dateField: "Check_In_Time",
        },
        { period: "this_year" },
      ),
      of(activityItems, "callsByPurpose"),
      chart("callsByOwner", "column", calls, "Owner"),
    ],
  },
  {
    id: "marketing-metrics",
    components: [...marketingItems.values()],
  },
];

const dueTasks: DashboardQuery = { ...leads, module: "Tasks", dateField: "Due_Date" };
const byValue = (field: string, limit: number | null) =>
  ({ grouping: { field, direction: "asc" }, order: "value_desc", limit }) as const;
const byWeek = (field: string) =>
  ({ grouping: { field, direction: "asc", unit: "week" }, period: "this_quarter" }) as const;
const open: DashboardQuery = { ...deals, criteria: stage("Open"), dateField: "Closing_Date" };
const closingAmount: DashboardQuery = { ...open, measure: amount };
const wonAmount: DashboardQuery = { ...won, measure: amount };

const owner: Criteria = { field: "Owner", comparator: "equal", value: { token: "CURRENTUSER" } };
/** Only the records of the person who looks. */
const mine = (query: DashboardQuery, ...more: Criteria[]): DashboardQuery => ({
  ...query,
  criteria: {
    groupOperator: "and",
    group: [owner, ...(query.criteria ? [query.criteria] : []), ...more],
  },
});

/**
 * The components of the ready-made home pages. They are on no dashboard anybody can open; the home
 * page and the lists behind its numbers read them by this id.
 */
export function managerHome(
  today: string,
  fiscalYear: FiscalYearSettings = CALENDAR_FISCAL_YEAR,
): DashboardInput {
  const low = { height: 1 } as const;
  const quarter = fiscalSpanOf(fiscalYear, "quarter", today);
  return {
    ...ORG_OVERVIEW,
    name: MANAGER_HOME_DASHBOARD,
    components: [
      component("myOpenDeals", "kpi", mine(open), low),
      component(
        "myUntouchedDeals",
        "kpi",
        mine(open, { field: "Last_Activity_Time", comparator: "is_empty", value: null }),
        low,
      ),
      component(
        "myCallsToday",
        "kpi",
        mine(calls, {
          field: "Call_Start_Time",
          comparator: "equal",
          value: { token: "TODAY" },
        }),
        low,
      ),
      component("myLeads", "kpi", mine(leads), low),
      component("myPipelineByStage", "funnel", mine(open), {
        grouping: { field: "Stage", direction: "asc" },
      }),
      component(
        "amountByStage",
        "column",
        { ...deals, measure: amount },
        { grouping: { field: "Stage", direction: "asc" } },
      ),
      component("dealsCreatedThisMonth", "kpi", deals, {
        ...low,
        period: "this_month",
        compare: true,
      }),
      component("thisMonthRevenue", "kpi", wonAmount, { ...low, period: "this_month" }),
      component("dealsClosingThisMonth", "kpi", open, { ...low, period: "this_month" }),
      component(
        "overdueTasks",
        "kpi",
        {
          ...dueTasks,
          criteria: {
            groupOperator: "and",
            group: [
              { field: "Due_Date", comparator: "less_than", value: today },
              { field: "Status", comparator: "not_equal", value: "Completed" },
            ],
          },
        },
        low,
      ),
      component("lastFourQuarters", "monitor", leads, {
        grouping: { field: "Created_Time", direction: "asc", unit: "quarter" },
        period: { from: shiftFiscalSpan(fiscalYear, quarter, -3).from, to: quarter.to },
        rows: [
          row("leadsCreated", leads),
          row("dealsCreated", deals),
          row("dealsWon", won),
          row("quarterRevenue", wonAmount),
        ],
      }),
      component("leadAnomaly", "anomaly", leads, byWeek("Created_Time")),
      component("leadsBySourceThisMonth", "donut", leads, {
        grouping: { field: "Lead_Source", direction: "asc" },
        period: "this_month",
      }),
      component("dealAnomaly", "anomaly", wonAmount, byWeek("Closing_Date")),
      component("pipelineByStage", "funnel", deals, {
        grouping: { field: "Stage", direction: "asc" },
      }),
      component("topOpenDeals", "table", closingAmount, {
        ...byValue("Account_Name", 10),
        period: "this_month",
      }),
      component("topClosedDeals", "table", wonAmount, {
        ...byValue("Account_Name", 10),
        period: "this_month",
      }),
      component(
        "bigDealsLost",
        "table",
        { ...closingAmount, criteria: stage("Closed Lost") },
        { ...byValue("Account_Name", 10), period: "this_month" },
      ),
      component("topAccounts", "table", wonAmount, {
        ...byValue("Account_Name", 20),
        period: "this_year",
      }),
      component("pipelineByRep", "table", closingAmount, {
        ...byValue("Owner", null),
        period: "this_quarter",
      }),
      component("topRepsByRevenue", "table", wonAmount, {
        ...byValue("Owner", 10),
        period: "this_quarter",
      }),
      component("topRepsByTasks", "table", dueTasks, {
        ...byValue("Owner", 10),
        period: "this_month",
      }),
    ],
  };
}

/** Titles that stand for a text of the message catalog. */
export const READY_TITLES: ReadonlySet<string> = new Set(
  [
    ...READY_DASHBOARDS.map(({ input }) => input.components),
    ...GALLERY.map((g) => g.components),
    // Any day: the texts do not depend on it.
    managerHome("2000-01-01").components,
  ]
    .flat()
    .flatMap(({ title, rows, conversion }) => [
      title,
      ...rows.map((line) => line.title),
      ...(conversion ? [conversion.first, ...conversion.stages.map(({ name }) => name)] : []),
    ]),
);
