import type { DashboardComponent, DashboardInput, DashboardQuery } from "@crm/core/dashboards";
import type { Criteria } from "@crm/core/records";

export const ORG_OVERVIEW_ID = "org-overview";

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
 * dashboard's; the goals are examples to be changed. Stored for an organization once somebody
 * who manages dashboards changes it.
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
  ],
};

/** Open deals by stage; also a component of home pages. */
export const PIPELINE: DashboardComponent = component(
  "pipeline",
  "column",
  { ...deals, criteria: stage("Open") },
  { grouping: { field: "Stage", direction: "asc" } },
);

/** Ready components on offer when somebody adds one to a dashboard. */
export const GALLERY: readonly DashboardComponent[] = [
  ...ORG_OVERVIEW.components,
  component(
    "invoicesThisMonth",
    "kpi",
    { ...leads, module: "Invoices" },
    { period: "this_month", compare: true },
  ),
  component(
    "quotesThisMonth",
    "kpi",
    { ...leads, module: "Quotes" },
    { period: "this_month", compare: true },
  ),
  PIPELINE,
  component(
    "accountsByIndustry",
    "donut",
    { ...leads, module: "Accounts" },
    { grouping: { field: "Industry", direction: "asc" }, width: 4 },
  ),
];

/** Titles that stand for a text of the message catalog. */
export const READY_TITLES: ReadonlySet<string> = new Set(
  GALLERY.flatMap(({ title, rows }) => [title, ...rows.map((line) => line.title)]),
);
