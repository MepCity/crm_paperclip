import type { DashboardComponent, DashboardInput, DashboardQuery } from "@crm/core/dashboards";
import {
  CALENDAR_FISCAL_YEAR,
  type FiscalYearSettings,
  fiscalSpanOf,
  shiftFiscalSpan,
} from "@crm/core/format";
import { MANAGER_HOME_DASHBOARD } from "@crm/core/home-pages/model";
import type { Criteria } from "@crm/core/records";

export const ORG_OVERVIEW_ID = "org-overview";
/** Dashboards of this application, whose texts come from the message catalog. */
export const isReadyDashboard = (id: string | null): boolean =>
  id === ORG_OVERVIEW_ID || id === MANAGER_HOME_DASHBOARD;

/** Stages carry a category, so renamed or added stages keep counting. */
const stage = (name: string): Criteria => ({
  field: "Stage",
  comparator: "equal",
  value: { token: "CATEGORY", name },
});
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

/**
 * The dashboard every organization starts with. Its numbers come from records like any other
 * dashboard's. Goals have no data source here, so the target meters wait for one to be set in
 * a copy.
 */
export const ORG_OVERVIEW: DashboardInput = {
  name: "Org Overview",
  description: "",
  folder: "",
  access: "everyone",
  sharedUsers: [],
  sharedRoles: [],
  period: null,
  components: [
    component("leadsThisMonth", "kpi", leads, { period: "this_month" }),
    component("revenueThisMonth", "kpi", { ...won, measure: amount }, { period: "this_month" }),
    component("dealsInPipeline", "kpi", { ...deals, criteria: stage("Open") }, {}),
    component(
      "accountsThisMonth",
      "kpi",
      { ...leads, module: "Accounts" },
      { period: "this_month", compare: true },
    ),
    component("leadTargetYear", "target", leads, { period: "this_year", width: 4 }),
    component(
      "revenueTargetYear",
      "target",
      { ...won, measure: amount },
      { period: "this_year", width: 8 },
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
  ],
};

/** Open deals by stage, for home pages; on no dashboard. */
export const PIPELINE: DashboardComponent = component(
  "pipeline",
  "column",
  { ...deals, criteria: stage("Open") },
  { grouping: { field: "Stage", direction: "asc" } },
);

const tasks: DashboardQuery = { ...leads, module: "Tasks", dateField: "Due_Date" };
const byValue = (field: string, limit: number | null) =>
  ({ grouping: { field, direction: "asc" }, order: "value_desc", limit }) as const;
const byWeek = (field: string) =>
  ({ grouping: { field, direction: "asc", unit: "week" }, period: "this_quarter" }) as const;
const open: DashboardQuery = { ...deals, criteria: stage("Open"), dateField: "Closing_Date" };
const openAmount: DashboardQuery = { ...open, measure: amount };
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
const calls: DashboardQuery = { ...leads, module: "Calls", dateField: "Call_Start_Time" };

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
          ...tasks,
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
          row("revenue", wonAmount),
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
      component("topOpenDeals", "table", openAmount, {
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
        { ...openAmount, criteria: stage("Closed Lost") },
        { ...byValue("Account_Name", 10), period: "this_month" },
      ),
      component("topAccounts", "table", wonAmount, {
        ...byValue("Account_Name", 20),
        period: "this_year",
      }),
      component("pipelineByRep", "table", openAmount, {
        ...byValue("Owner", null),
        period: "this_quarter",
      }),
      component("topRepsByRevenue", "table", wonAmount, {
        ...byValue("Owner", 10),
        period: "this_quarter",
      }),
      component("topRepsByTasks", "table", tasks, {
        ...byValue("Owner", 10),
        period: "this_month",
      }),
    ],
  };
}
