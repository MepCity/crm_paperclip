import type { ReportInput } from "@crm/core/definitions";
import type { Criteria, CriteriaValue, FieldValue, RecordData } from "@crm/core/records";
import { storedInstant } from "@crm/core/records/activities";
import { DEAL_TEAM_FIELD, OWNER_ROLE, type SplitKind } from "@crm/core/records/deal-team";

export type SystemFolder =
  | "outreach"
  | "meeting"
  | "deal"
  | "lead"
  | "campaign"
  | "caseSolution"
  | "product"
  | "quote"
  | "invoice"
  | "salesMetrics"
  | "project"
  | "accountContact"
  | "vendor"
  | "salesOrder"
  | "purchaseOrder";

export interface ReadyMadeReport {
  id: string;
  systemFolder: SystemFolder;
  input: ReportInput;
  /** Metrics people expect here that this application does not record. */
  untracked: readonly string[];
  /** What has to be switched on for it to be there: team selling, or one of its splits. */
  needs?: "team" | SplitKind;
  /** A rule stored conditions cannot express, e.g. "from now on". */
  keep?: (record: RecordData, now: Date, timeZone: string) => boolean;
}

/** Names and descriptions are shown from the message catalog. */
const base = {
  description: "",
  criteria: null,
  aggregates: [],
  sort: null,
  folder: "",
  grouping: [],
} as const;
const timeOf = (record: RecordData, field: string, timeZone: string) => {
  const value = record.fields[field];
  return typeof value === "string" ? storedInstant(record, field, value, timeZone) : Number.NaN;
};
const pointsTo = (value: FieldValue | undefined, module: string) =>
  typeof value === "object" && value !== null && "module" in value && value.module === module;

/**
 * Sending is recorded per campaign ("Num Sent"). Tracking of single messages does not exist here,
 * so those metrics stay empty and the report says so.
 */
const MESSAGE_METRICS = [
  "Bounced",
  "Tracked",
  "Bounced Among Tracked",
  "Opened",
  "Clicked",
  "Replied",
  "Received",
] as const;
const outreach = (
  name: string,
  input: Partial<ReportInput>,
  extra: Partial<ReadyMadeReport> = {},
) => ({
  systemFolder: "outreach" as const,
  untracked: MESSAGE_METRICS,
  input: {
    ...base,
    name,
    module: "Campaigns",
    columns: ["Campaign_Name", "Num_sent"],
    aggregates: [{ field: "Num_sent", function: "sum" as const }],
    ...input,
  },
  ...extra,
});
const meeting = (
  name: string,
  input: Partial<ReportInput>,
  keep?: ReadyMadeReport["keep"],
): Omit<ReadyMadeReport, "id"> => ({
  systemFolder: "meeting",
  untracked: [],
  input: {
    ...base,
    name,
    module: "Events",
    columns: ["Event_Title", "Owner", "Start_DateTime", "End_DateTime", "Venue"],
    sort: { field: "Start_DateTime", direction: "asc" },
    ...input,
  },
  ...(keep ? { keep } : {}),
});

/** A report whose stored definition says everything. */
const plain = (
  systemFolder: SystemFolder,
  module: string,
  name: string,
  columns: readonly string[],
  input: Partial<ReportInput> = {},
): Omit<ReadyMadeReport, "id"> => ({
  systemFolder,
  untracked: [],
  input: { ...base, name, module, columns, ...input },
});
const by = (...fields: string[]): Pick<ReportInput, "grouping"> => ({
  grouping: fields.map((field) => ({ field, direction: "asc" as const })),
});
const sum = (field: string) => ({ field, function: "sum" as const });
const equal = (field: string, value: CriteriaValue): Criteria => ({
  field,
  comparator: "equal",
  value,
});
const allOf = (...group: Criteria[]): Criteria => ({ groupOperator: "and", group });

// As in the Leads list, a converted lead only counts where conversion is the subject.
const openLead = equal("Converted__s", false);
const converted = equal("Converted__s", true);
const LEAD = ["Full_Name", "Company", "Email", "Phone"];
const leads = (name: string, input: Partial<ReportInput>, columns = LEAD) =>
  plain("lead", "Leads", name, columns, { criteria: openLead, ...input });
/** Durations are days; only a won deal has taken its whole sales time. */
const duration = (name: string, field: string, group: string) =>
  plain("salesMetrics", "Deals", name, ["Deal_Name", "Amount", "Closing_Date", field], {
    ...by(group),
    criteria: equal("Stage", "Closed Won"),
    aggregates: [{ field, function: "average" }],
  });
const conversion = (name: string, input: Partial<ReportInput>) =>
  plain(
    "salesMetrics",
    "Leads",
    name,
    ["Full_Name", "Company", "Converted_Date_Time", "Lead_Conversion_Time"],
    {
      criteria: converted,
      aggregates: [{ field: "Lead_Conversion_Time", function: "average" }],
      ...input,
    },
  );
const invoices = (name: string, group: string) =>
  plain("invoice", "Invoices", name, ["Subject", "Invoice_Date", "Due_Date", "Grand_Total"], {
    ...by(group),
    aggregates: [sum("Grand_Total")],
  });
const quotes = (name: string, group: string) =>
  plain("quote", "Quotes", name, ["Subject", "Valid_Till", "Grand_Total"], {
    ...by(group),
    aggregates: [sum("Grand_Total")],
  });
const salesOrders = (name: string, group: string) =>
  plain(
    "salesOrder",
    "Sales_Orders",
    name,
    ["Subject", "Account_Name", "Status", "Due_Date", "Grand_Total"].filter((f) => f !== group),
    { ...by(group), aggregates: [sum("Grand_Total")] },
  );
const purchaseOrders = (
  folder: SystemFolder,
  name: string,
  group: string,
  input: Partial<ReportInput> = {},
) =>
  plain(
    folder,
    "Purchase_Orders",
    name,
    ["Subject", "Vendor_Name", "Status", "PO_Date", "Grand_Total"].filter((f) => f !== group),
    { ...by(group), aggregates: [sum("Grand_Total")], ...input },
  );
/** The largest total first. */
const ranked = (field: string): Pick<ReportInput, "grouping"> => ({
  grouping: [{ field, direction: "desc", by: "summary" }],
});
const filled = (field: string): Criteria => ({ field, comparator: "is_not_empty", value: null });
const cases = (name: string, input: Partial<ReportInput>) =>
  plain(
    "caseSolution",
    "Cases",
    name,
    ["Case_Number", "Subject", "Account_Name", "No_of_comments"],
    input,
  );
const MEMBERS = "Campaign_Members<Campaign";
const REVENUE = "Deals<Campaign_Source";
const TIME = "Project_Time_Logs<Project";
const PRODUCT_CASES = "Cases<Product_Name";

/** Ids follow the position, and favourites keep them: new reports go to the end. */
const TEAM = `Deals<${DEAL_TEAM_FIELD}`;
const TEAM_DEAL = ["Deal_Name", "Account_Name", "Stage", "Closing_Date"];
const IN_TEAMS: ReportInput["related"] = [
  { type: "subform", module: "Deals", link: DEAL_TEAM_FIELD, include: "matching" },
];

const REPORTS: readonly Omit<ReadyMadeReport, "id">[] = [
  outreach("Weekly outreach overview", {
    grouping: [{ field: "Start_Date", direction: "desc", unit: "week" }],
  }),
  outreach("Message engagement summary", {}),
  outreach("Follow-up coverage", { grouping: [{ field: "Status", direction: "asc" }] }),
  outreach("Team response overview", { grouping: [{ field: "Owner", direction: "asc" }] }),
  outreach("Outreach delivery summary", { grouping: [{ field: "Type", direction: "asc" }] }),
  outreach(
    "Message volume by week",
    {
      columns: ["Campaign_Name", "Start_Date", "Num_sent"],
      grouping: [{ field: "Start_Date", direction: "desc", unit: "week" }],
    },
    { untracked: ["Received"] },
  ),
  // Without recorded replies nobody can say which outreach went unanswered.
  outreach("Unanswered outreach", {}, { untracked: ["Replied"], keep: () => false }),
  meeting("Meeting attendance overview", {
    columns: ["Event_Title", "Owner", "Start_DateTime", "Participants", "Check_In_Status"],
  }),
  meeting(
    "Upcoming meeting summary",
    {},
    (record, now, timeZone) => timeOf(record, "Start_DateTime", timeZone) >= now.getTime(),
  ),
  meeting("Meeting coverage by region", {
    columns: ["Event_Title", "Owner", "Start_DateTime", "Check_In_City", "Venue"],
    grouping: [
      { field: "Check_In_Country", direction: "asc" },
      { field: "Check_In_State", direction: "asc" },
    ],
  }),
  meeting(
    "Completed meeting overview",
    { sort: { field: "End_DateTime", direction: "desc" } },
    (record, now, timeZone) => timeOf(record, "End_DateTime", timeZone) < now.getTime(),
  ),
  meeting(
    "Lead meeting summary",
    { columns: ["Event_Title", "Who_Id", "Owner", "Start_DateTime", "End_DateTime", "Venue"] },
    (record) => pointsTo(record.fields.Who_Id, "Leads") || pointsTo(record.fields.What_Id, "Leads"),
  ),
  meeting(
    "Account meeting summary",
    { columns: ["Event_Title", "What_Id", "Owner", "Start_DateTime", "End_DateTime", "Venue"] },
    (record) => pointsTo(record.fields.What_Id, "Accounts"),
  ),
  duration("Overall sales duration by deal type", "Overall_Sales_Duration", "Type"),
  duration("Overall sales duration by lead source", "Overall_Sales_Duration", "Lead_Source"),
  duration("Sales cycle duration by deal type", "Sales_Cycle_Duration", "Type"),
  duration("Sales cycle duration by lead source", "Sales_Cycle_Duration", "Lead_Source"),
  duration("Sales cycle duration by owner", "Sales_Cycle_Duration", "Owner"),
  conversion("Lead conversion time by source", by("Lead_Source")),
  conversion("Lead conversion time by industry", by("Industry")),
  conversion("Lead conversion time by owner, last 6 months", {
    ...by("Owner"),
    criteria: allOf(converted, {
      field: "Converted_Date_Time",
      comparator: "less_equal",
      value: { token: "AGEINDAYS", offset: 6, unit: "months" },
    }),
  }),
  conversion("Converted lead count by owner", { ...by("Owner"), aggregates: [] }),
  plain("deal", "Deals", "Deals by stage and type", ["Deal_Name", "Closing_Date", "Amount"], {
    ...by("Stage", "Type"),
    aggregates: [sum("Amount")],
  }),
  leads("Leads by industry", by("Industry")),
  leads("Leads by source", by("Lead_Source")),
  leads("Leads by status", by("Lead_Status")),
  leads("Leads by owner", by("Owner")),
  leads("Leads created today", {
    criteria: allOf(openLead, equal("Created_Time", { token: "TODAY" })),
    sort: { field: "Created_Time", direction: "desc" },
  }),
  leads(
    "Converted leads",
    { criteria: converted, sort: { field: "Converted_Date_Time", direction: "desc" } },
    [
      "Full_Name",
      "Converted_Account",
      "Converted_Contact",
      "Converted_Deal",
      "Converted_Date_Time",
    ],
  ),
  plain(
    "campaign",
    "Campaigns",
    "Campaign members by status",
    [`${MEMBERS}.Lead`, `${MEMBERS}.Contact`],
    {
      ...by("Campaign_Name", `${MEMBERS}.Member_Status`),
      related: [
        { type: "child", module: "Campaign_Members", link: "Campaign", include: "matching" },
      ],
    },
  ),
  plain(
    "campaign",
    "Campaigns",
    "Campaign revenue",
    [`${REVENUE}.Deal_Name`, `${REVENUE}.Stage`, `${REVENUE}.Closing_Date`, `${REVENUE}.Amount`],
    {
      ...by("Campaign_Name"),
      aggregates: [sum(`${REVENUE}.Amount`)],
      related: [{ type: "child", module: "Deals", link: "Campaign_Source", include: "matching" }],
    },
  ),
  cases("Cases by status", by("Status")),
  cases("Cases by priority", by("Priority")),
  cases("Cases by origin", by("Case_Origin")),
  cases("Cases by comments", { sort: { field: "No_of_comments", direction: "desc" } }),
  plain(
    "caseSolution",
    "Solutions",
    "Most commented solutions",
    ["Solution_Title", "Status", "No_of_comments"],
    { sort: { field: "No_of_comments", direction: "desc" } },
  ),
  plain("product", "Products", "Products by category", ["Product_Name", "Unit_Price"], {
    ...by("Product_Category"),
  }),
  plain(
    "product",
    "Products",
    "Products by cases",
    [`${PRODUCT_CASES}.Case_Number`, `${PRODUCT_CASES}.Subject`, `${PRODUCT_CASES}.Status`],
    {
      ...by("Product_Name"),
      related: [{ type: "child", module: "Cases", link: "Product_Name", include: "matching" }],
    },
  ),
  plain(
    "product",
    "Products",
    "Product support expiring this month",
    ["Product_Name", "Product_Category", "Support_Expiry_Date"],
    {
      criteria: equal("Support_Expiry_Date", { token: "PERIOD", name: "THIS_MONTH" }),
      sort: { field: "Support_Expiry_Date", direction: "asc" },
    },
  ),
  quotes("Quotes by stage", "Quote_Stage"),
  quotes("Quotes by account", "Account_Name"),
  invoices("Invoices by status", "Status"),
  invoices("Invoices by account", "Account_Name"),
  plain(
    "project",
    "Projects",
    "Projects by status",
    ["Project_Name", "Owner", "End_Date", "Progress", "Budget"],
    {
      ...by("Status"),
      aggregates: [sum("Budget")],
    },
  ),
  plain(
    "project",
    "Projects",
    "Budgeted and logged hours by owner",
    ["Project_Name", "Status", "Budgeted_Hours", "Logged_Hours", "Billable_Hours"],
    { ...by("Owner"), aggregates: [sum("Budgeted_Hours"), sum("Logged_Hours")] },
  ),
  plain(
    "project",
    "Projects",
    "Project time by person",
    ["Project_Name", `${TIME}.Task`, `${TIME}.Log_Date`, `${TIME}.Billable`, `${TIME}.Minutes`],
    {
      ...by(`${TIME}.Member`),
      aggregates: [sum(`${TIME}.Minutes`)],
      related: [
        { type: "child", module: "Project_Time_Logs", link: "Project", include: "matching" },
      ],
    },
  ),
  // The identifiers count: new ones go to the end.
  {
    // Somebody in both splits has a row for each; the owner is no member.
    ...plain(
      "deal",
      "Deals",
      "Deals by team member",
      [...TEAM_DEAL, `${TEAM}.Team_Role`, `${TEAM}.Team_Access`, `${TEAM}.Split_Type`],
      {
        ...by(`${TEAM}.Member`),
        criteria: {
          field: `${TEAM}.Team_Role`,
          comparator: "not_equal",
          value: OWNER_ROLE,
        },
        related: IN_TEAMS,
      },
    ),
    needs: "team",
  },
  {
    ...plain(
      "deal",
      "Deals",
      "Revenue split by team member",
      [...TEAM_DEAL, `${TEAM}.Team_Role`, `${TEAM}.Split_Percentage`, `${TEAM}.Split_Amount`],
      {
        ...by(`${TEAM}.Member`),
        criteria: equal(`${TEAM}.Split_Type`, "revenue"),
        aggregates: [sum(`${TEAM}.Split_Amount`)],
        related: IN_TEAMS,
      },
    ),
    needs: "revenue",
  },
  salesOrders("Sales orders by owner", "Owner"),
  salesOrders("Sales orders by status", "Status"),
  salesOrders("Sales orders by account", "Account_Name"),
  purchaseOrders("purchaseOrder", "Purchase orders by status", "Status"),
  // Orders carry the contact and the vendor as links: two with the same name stay two groups.
  purchaseOrders("purchaseOrder", "Contacts and their purchases", "Contact_Name", {
    criteria: filled("Contact_Name"),
  }),
  // How often we buy from whom; the amounts are the report below.
  purchaseOrders("vendor", "Vendors and their purchases", "Vendor_Name", {
    aggregates: [],
    sort: { field: "PO_Date", direction: "desc" },
  }),
  purchaseOrders("vendor", "Vendors by amount", "Vendor_Name", ranked("Vendor_Name")),
  plain(
    "accountContact",
    "Accounts",
    "Accounts by industry",
    ["Account_Name", "Account_Type", "Phone", "Website", "Owner"],
    by("Industry"),
  ),
  // The accounts that brought the most money: their won deals, whatever the stage is called.
  plain(
    "accountContact",
    "Deals",
    "Key accounts",
    ["Deal_Name", "Closing_Date", "Owner", "Amount"],
    {
      ...ranked("Account_Name"),
      aggregates: [sum("Amount")],
      criteria: allOf(
        equal("Stage", { token: "CATEGORY", name: "Closed Won" }),
        filled("Account_Name"),
      ),
    },
  ),
  plain(
    "accountContact",
    "Contacts",
    "Contact mailing list",
    [
      "Full_Name",
      "Account_Name",
      "Mailing_Flat_House_No_Building_Apartment_Name",
      "Mailing_Street",
      "Mailing_City",
      "Mailing_State",
      "Mailing_Zip",
      "Mailing_Country",
      "Email",
    ],
    { sort: { field: "Full_Name", direction: "asc" } },
  ),
];

export const READY_MADE_REPORTS: readonly ReadyMadeReport[] = REPORTS.map((report, index) => ({
  ...report,
  id: `sample-report-${index + 1}`,
}));

/** A copy keeps everything only when stored conditions can express the report. */
export const isCloneable = (report: ReadyMadeReport) =>
  !report.keep && report.untracked.length === 0;
