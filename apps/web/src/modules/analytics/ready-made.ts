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
    { period: "this_year", target: 10_000, width: 8 },
  ),
  component("performanceMonitor", "monitor", leads, {
    period: "last_3_months",
    width: 5,
    rows: [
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
    ],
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
      period: "last_3_months",
      order: "value_desc",
      limit: 10,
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

const LEAD_ANALYTICS = ready("Lead Analytics", [
  component("leadsToday", "kpi", leads, compared("today")),
  component("leadsThisWeek", "kpi", leads, compared("this_week")),
  component("topLeadSources", "table", leads, {
    ...ranking("Lead_Source", 10),
    period: "this_year",
  }),
  component("topLeadOwners", "table", leads, { ...ranking("Owner", 5), period: "this_year" }),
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
    width: 6,
    height: 3,
  }),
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
    period: "this_year",
  }),
  component("dealsByStages", "funnel", deals, { grouping: by("Stage"), width: 5, height: 4 }),
  component("openAmountByUsers", "table", openAmount, {
    ...ranking("Owner", 20),
    period: "this_year",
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
    grouping: by("Type"),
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

/** Ready components on offer when somebody adds one to a dashboard, by the dashboard they suit. */
export const GALLERY: readonly {
  id: ReadyDashboardId;
  components: readonly DashboardComponent[];
}[] = [
  {
    id: ORG_OVERVIEW_ID,
    components: [
      ...ORG_OVERVIEW.components,
      component(
        "invoicesThisMonth",
        "kpi",
        { ...leads, module: "Invoices" },
        { period: "this_month" },
      ),
      component("quotesThisMonth", "kpi", { ...leads, module: "Quotes" }, { period: "this_month" }),
      PIPELINE,
      component(
        "accountsByIndustry",
        "donut",
        { ...leads, module: "Accounts" },
        { grouping: by("Industry"), width: 4 },
      ),
    ],
  },
  {
    id: "lead-analytics",
    components: [
      ...LEAD_ANALYTICS.components,
      LEADS_THIS_MONTH,
      component("junkLeads", "kpi", { ...leads, criteria: junk }, {}),
      component("leadsByStatus", "donut", leads, { grouping: by("Lead_Status"), width: 4 }),
    ],
  },
  {
    id: "deal-insights",
    components: [
      ...DEAL_INSIGHTS.components,
      component("dealsByLeadSource", "column", deals, { grouping: by("Lead_Source"), width: 6 }),
    ],
  },
  {
    id: "activity-stats",
    components: [
      ...ACTIVITY_STATS.components,
      component("callsByOwner", "column", calls, { grouping: by("Owner"), width: 6 }),
    ],
  },
  { id: "marketing-metrics", components: MARKETING_METRICS.components },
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
    .flatMap(({ title, rows }) => [title, ...rows.map((line) => line.title)]),
);
