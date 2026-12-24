import type { ReportInput } from "@crm/core/definitions";
import type { Criteria, CriteriaValue, FieldValue, RecordData } from "@crm/core/records";
import { DEAL_TEAM_FIELD, OWNER_ROLE, type SplitKind } from "@crm/core/records/deal-team";
import type { ActivitySummary } from "./activity-summary";
import type { ReadyTexts } from "./port";

/** In the order of the folder chooser. */
export const SYSTEM_FOLDERS = [
  "accountContact",
  "deal",
  "lead",
  "campaign",
  "caseSolution",
  "product",
  "vendor",
  "quote",
  "salesOrder",
  "purchaseOrder",
  "invoice",
  "salesMetrics",
  "outreach",
  "meeting",
  "project",
] as const;
export type SystemFolder = (typeof SYSTEM_FOLDERS)[number];

export interface ReadyMadeReport {
  id: string;
  systemFolder: SystemFolder;
  input: ReportInput;
  /** Metrics people expect here that this application does not record. */
  untracked: readonly string[];
  /** What has to be switched on for it to be there: team selling, or one of its splits. */
  needs?: "team" | SplitKind;
  /** A rule stored conditions cannot express, e.g. "linked to a lead". */
  keep?: (record: RecordData) => boolean;
  /** Everything it would show comes from a mail account: no record is read. */
  mailOnly?: true;
  /** Counted from calls, meetings and tasks together, instead of one module. */
  activities?: ActivitySummary;
  /** Not among the reports of the list; its address, favourites and home pages keep working. */
  offList?: true;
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
const pointsTo = (value: FieldValue | undefined, module: string) =>
  typeof value === "object" && value !== null && "module" in value && value.module === module;

/** What happened to single messages is only known to a mail account. */
const MESSAGE_METRICS = [
  "Sent",
  "Bounced",
  "Tracked",
  "Bounced Among Tracked",
  "Opened",
  "Clicked",
  "Replied",
  "Received",
] as const;
const mail = (name: string, untracked: readonly string[]): Omit<ReadyMadeReport, "id"> => ({
  systemFolder: "outreach",
  untracked,
  input: { ...base, name, module: "Contacts", columns: [] },
  mailOnly: true,
});
const activities = (
  name: string,
  summary: ActivitySummary,
  untracked: readonly string[],
): Omit<ReadyMadeReport, "id"> => ({
  systemFolder: "outreach",
  untracked,
  input: { ...base, name, module: "Calls", columns: ["Owner"] },
  activities: summary,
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
const inStage = (name: string) => equal("Stage", { token: "CATEGORY", name });
const won = inStage("Closed Won");
const thisMonth = (field: string) => equal(field, { token: "PERIOD", name: "THIS_MONTH" });
const deals = (name: string, input: Partial<ReportInput>) =>
  plain("deal", "Deals", name, ["Deal_Name", "Account_Name", "Closing_Date", "Amount"], {
    aggregates: [sum("Amount")],
    ...input,
  });
/** Durations are days; only a won deal has taken its whole sales time. */
const duration = (name: string, field: string, group: string) =>
  plain("salesMetrics", "Deals", name, ["Deal_Name", "Amount", "Closing_Date", field], {
    ...by(group),
    criteria: won,
    aggregates: [{ field, function: "average" }],
  });
const conversion = (name: string, group: string, input: Partial<ReportInput> = {}) =>
  plain(
    "salesMetrics",
    "Leads",
    name,
    ["Full_Name", "Company", "Converted_Date_Time", "Lead_Conversion_Time"],
    {
      ...by(group),
      criteria: allOf(converted, {
        field: "Converted_Date_Time",
        comparator: "less_equal",
        value: { token: "AGEINDAYS", offset: 6, unit: "months" },
      }),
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
const CHECK_IN = ["Event_Title", "Owner", "Check_In_Time", "Check_In_Address"];
const checkIns = (
  name: string,
  input: Partial<ReportInput>,
  keep?: ReadyMadeReport["keep"],
): Omit<ReadyMadeReport, "id"> => ({
  ...plain("meeting", "Events", name, CHECK_IN, {
    criteria: filled("Check_In_Time"),
    sort: { field: "Check_In_Time", direction: "desc" },
    ...input,
  }),
  ...(keep ? { keep } : {}),
});
const byMonth = (field: string): Pick<ReportInput, "grouping"> => ({
  grouping: [
    { field, direction: "asc" },
    { field: "Check_In_Time", direction: "desc", unit: "month" },
  ],
});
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

const TEAM = `Deals<${DEAL_TEAM_FIELD}`;
const TEAM_DEAL = ["Deal_Name", "Account_Name", "Stage", "Closing_Date"];
const IN_TEAMS: ReportInput["related"] = [
  { type: "subform", module: "Deals", link: DEAL_TEAM_FIELD, include: "matching" },
];

/**
 * In the order of the list. Favourites, schedules, charts and home pages keep the number of a
 * report: a new one takes the next number wherever it stands, and a number is never used again.
 */
const REPORTS: readonly (readonly [number, Omit<ReadyMadeReport, "id">])[] = [
  [59, mail("Top 10 Templates by Click Rate", ["Template Name", ...MESSAGE_METRICS])],
  [60, mail("Top 10 Templates by Open Rate", ["Template Name", ...MESSAGE_METRICS])],
  [
    61,
    activities(
      "Email and Activities Analytics Report",
      {
        byDay: true,
        metrics: [
          "Dialled",
          "Received Calls",
          "Total Call Duration",
          "Events",
          "Event Duration",
          "Check-Ins",
          "Tasks Completed",
        ],
      },
      ["Sent", "Replied"],
    ),
  ],
  [
    62,
    activities(
      "Email and Call Analytics Report",
      { byDay: false, metrics: ["Attended", "Missed"] },
      ["Sent", "Replied"],
    ),
  ],
  [63, mail("Top 10 Users", ["User", ...MESSAGE_METRICS])],
  [
    64,
    mail("Email Analytics", [
      "Date",
      "Template Name",
      "Module",
      "User",
      "Sent",
      "Bounced",
      "Opened",
      "Clicked",
    ]),
  ],
  [65, mail("Bounce Report", ["Recipient", "Bounce Reason", "Bounce Date", "Related Record"])],
  [
    66,
    plain(
      "meeting",
      "Events",
      "Planned Vs Realized Meetings this Month",
      ["Event_Title", "Owner", "Start_DateTime", "Check_In_Time"],
      {
        ...by("Check_In_Status"),
        criteria: thisMonth("Start_DateTime"),
        sort: { field: "Start_DateTime", direction: "asc" },
      },
    ),
  ],
  [67, checkIns("Number of Check-Ins by Salesperson", byMonth("Check_In_By"))],
  [68, checkIns("Number of Check-Ins by Locality", byMonth("Check_In_City"))],
  [
    69,
    checkIns("Check-Ins by Locality", {
      ...by("Check_In_City"),
      columns: [...CHECK_IN, "Check_In_State", "Check_In_Country", "Check_In_Comment"],
    }),
  ],
  [
    70,
    checkIns("Check-Ins for Leads", by("Who_Id"), ({ fields }) => pointsTo(fields.Who_Id, "Leads")),
  ],
  [
    71,
    checkIns("Check-Ins for Accounts", by("What_Id"), ({ fields }) =>
      pointsTo(fields.What_Id, "Accounts"),
    ),
  ],
  [14, duration("Overall Sales Duration Across Deal Type", "Overall_Sales_Duration", "Type")],
  [
    15,
    duration("Overall Sales Duration Across Lead Sources", "Overall_Sales_Duration", "Lead_Source"),
  ],
  [16, duration("Sales Cycle Duration Across Deal Type", "Sales_Cycle_Duration", "Type")],
  [17, duration("Sales Cycle Duration Across Lead Sources", "Sales_Cycle_Duration", "Lead_Source")],
  [19, conversion("Lead Conversion Across Sources", "Lead_Source")],
  [20, conversion("Lead Conversion Across Industries", "Industry")],
  [22, conversion("Lead Conversion Count across Owners", "Owner", { aggregates: [] })],
  [21, conversion("Lead Conversion Across Owners", "Owner")],
  [18, duration("Sales Cycle Duration Across Owners", "Sales_Cycle_Duration", "Owner")],
  [49, salesOrders("Sales Orders by Owner", "Owner")],
  [42, invoices("Invoices by Status", "Status")],
  [43, invoices("Invoices by Accounts", "Account_Name")],
  [50, salesOrders("Sales Orders by Status", "Status")],
  [51, salesOrders("Sales Orders by Accounts", "Account_Name")],
  [40, quotes("Quotes by Stage", "Quote_Stage")],
  [41, quotes("Quotes by Accounts", "Account_Name")],
  [52, purchaseOrders("purchaseOrder", "Purchase Orders by Status", "Status")],
  // Orders carry the contact and the vendor as links: two with the same name stay two groups.
  [
    53,
    purchaseOrders("purchaseOrder", "Contacts vs Purchases", "Contact_Name", {
      criteria: filled("Contact_Name"),
    }),
  ],
  // How often we buy from whom; the amounts are the report below.
  [
    54,
    purchaseOrders("vendor", "Vendors vs Purchases", "Vendor_Name", {
      aggregates: [],
      sort: { field: "PO_Date", direction: "desc" },
    }),
  ],
  [23, deals("Stage Vs Deal Type Report", by("Stage", "Type"))],
  [55, purchaseOrders("vendor", "Amount by Vendors", "Vendor_Name", ranked("Vendor_Name"))],
  [
    38,
    plain(
      "product",
      "Products",
      "Products by Cases",
      [`${PRODUCT_CASES}.Case_Number`, `${PRODUCT_CASES}.Subject`, `${PRODUCT_CASES}.Status`],
      {
        ...by("Product_Name"),
        related: [{ type: "child", module: "Cases", link: "Product_Name", include: "matching" }],
      },
    ),
  ],
  [
    39,
    plain(
      "product",
      "Products",
      "Products by Support Termination Date",
      ["Product_Name", "Product_Category", "Support_Expiry_Date"],
      {
        criteria: thisMonth("Support_Expiry_Date"),
        sort: { field: "Support_Expiry_Date", direction: "asc" },
      },
    ),
  ],
  [
    37,
    plain(
      "product",
      "Products",
      "Products by Category",
      ["Product_Name", "Unit_Price"],
      by("Product_Category"),
    ),
  ],
  [35, cases("Cases by Comments", { sort: { field: "No_of_comments", direction: "desc" } })],
  [33, cases("Cases by Priority", by("Priority"))],
  [32, cases("Cases by Status", by("Status"))],
  [34, cases("Cases by Origin", by("Case_Origin"))],
  [
    36,
    plain(
      "caseSolution",
      "Solutions",
      "Popular Solutions",
      ["Solution_Title", "Status", "No_of_comments"],
      { sort: { field: "No_of_comments", direction: "desc" } },
    ),
  ],
  [
    30,
    plain(
      "campaign",
      "Campaigns",
      "Campaign Leads",
      [`${MEMBERS}.Lead`, `${MEMBERS}.Member_Status`],
      {
        ...by("Campaign_Name"),
        criteria: filled(`${MEMBERS}.Lead`),
        related: [
          { type: "child", module: "Campaign_Members", link: "Campaign", include: "matching" },
        ],
      },
    ),
  ],
  [
    31,
    plain(
      "campaign",
      "Campaigns",
      "Campaigns Revenue Report",
      [`${REVENUE}.Deal_Name`, `${REVENUE}.Stage`, `${REVENUE}.Closing_Date`, `${REVENUE}.Amount`],
      {
        ...by("Campaign_Name"),
        aggregates: [sum(`${REVENUE}.Amount`)],
        related: [{ type: "child", module: "Deals", link: "Campaign_Source", include: "matching" }],
      },
    ),
  ],
  [24, leads("Leads by Industry", by("Industry"))],
  [
    29,
    leads(
      "Converted Leads",
      { criteria: converted, sort: { field: "Converted_Date_Time", direction: "desc" } },
      [
        "Full_Name",
        "Converted_Account",
        "Converted_Contact",
        "Converted_Deal",
        "Converted_Date_Time",
      ],
    ),
  ],
  [27, leads("Leads by Ownership", by("Owner"))],
  [
    28,
    leads("Today's Leads", {
      criteria: allOf(openLead, equal("Created_Time", { token: "TODAY" })),
      sort: { field: "Created_Time", direction: "desc" },
    }),
  ],
  [26, leads("Leads by Status", by("Lead_Status"))],
  [25, leads("Leads by Source", by("Lead_Source"))],
  [72, deals("Today's Sales", { criteria: allOf(won, equal("Closing_Date", { token: "TODAY" })) })],
  [73, deals("This Month Sales", { criteria: allOf(won, thisMonth("Closing_Date")) })],
  [74, deals("Sales by Lead Source", { ...by("Lead_Source"), criteria: won })],
  [75, deals("Pipeline by Probability", by("Probability"))],
  [
    76,
    deals("Open Deals", {
      criteria: inStage("Open"),
      sort: { field: "Closing_Date", direction: "asc" },
    }),
  ],
  [77, deals("Deals by Type", by("Type"))],
  [
    78,
    deals("Lost Deals", {
      criteria: inStage("Closed Lost"),
      sort: { field: "Closing_Date", direction: "desc" },
    }),
  ],
  [79, deals("Sales Person's Performance Report", { ...by("Owner"), criteria: won })],
  [
    80,
    deals("Deals Closing by this Month", {
      criteria: thisMonth("Closing_Date"),
      sort: { field: "Closing_Date", direction: "asc" },
    }),
  ],
  [81, deals("Pipeline by Stage", by("Stage"))],
  [
    56,
    plain(
      "accountContact",
      "Accounts",
      "Accounts by Industry",
      ["Account_Name", "Account_Type", "Phone", "Website", "Owner"],
      by("Industry"),
    ),
  ],
  // The accounts with the most deals first.
  [
    57,
    plain(
      "accountContact",
      "Deals",
      "Key Accounts",
      ["Deal_Name", "Stage", "Closing_Date", "Owner", "Amount"],
      { ...ranked("Account_Name"), criteria: filled("Account_Name") },
    ),
  ],
  [
    58,
    plain(
      "accountContact",
      "Contacts",
      "Contact Mailing List",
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
  ],
  [
    44,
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
  ],
  [
    45,
    plain(
      "project",
      "Projects",
      "Budgeted and logged hours by owner",
      ["Project_Name", "Status", "Budgeted_Hours", "Logged_Hours", "Billable_Hours"],
      { ...by("Owner"), aggregates: [sum("Budgeted_Hours"), sum("Logged_Hours")] },
    ),
  ],
  [
    46,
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
  ],
  [
    47,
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
      offList: true,
    },
  ],
  [
    48,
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
      offList: true,
    },
  ],
];

export const READY_MADE_REPORTS: readonly ReadyMadeReport[] = REPORTS.map(([number, report]) => ({
  ...report,
  id: `sample-report-${number}`,
}));

/** Reports that measured something else until migration 0342, and the one that took their place. */
const REPLACED: Readonly<Record<string, number>> = {
  1: 61,
  2: 64,
  3: 64,
  4: 62,
  5: 64,
  6: 61,
  7: 64,
  8: 66,
  9: 66,
  10: 68,
  11: 66,
  12: 70,
  13: 71,
};
/** The id a report has now; old addresses and home pages may still name the one before. */
export const currentReportId = (id: string): string => {
  const next = REPLACED[id.replace(/^sample-report-/, "")];
  return next && id.startsWith("sample-report-") ? `sample-report-${next}` : id;
};

const FOLDER_KEY = "system:";
/** A ready-made folder as the folder of a stored report. */
export const systemFolderKey = (folder: SystemFolder) => `${FOLDER_KEY}${folder}`;
export const systemFolderOf = (folder: string): SystemFolder | null =>
  SYSTEM_FOLDERS.find((name) => folder === systemFolderKey(name)) ?? null;
/** The report as delivered, in the form in which a changed one is stored. */
export const deliveredReport = (report: ReadyMadeReport): ReportInput => ({
  ...report.input,
  folder: systemFolderKey(report.systemFolder),
});
/** Which texts nobody changed, so that they follow the language of whoever looks. */
export function readyTexts(
  id: string,
  now: Pick<ReportInput, "name" | "description">,
): ReadyTexts | undefined {
  const input = READY_MADE_REPORTS.find((report) => report.id === id)?.input;
  return (
    input && { name: input.name === now.name, description: input.description === now.description }
  );
}
/** A report that is not read from the records of one module: no filter, chart or link to a row. */
export const isFixed = (report: ReadyMadeReport) => Boolean(report.mailOnly || report.activities);

/** A copy keeps everything only when stored conditions can express the report. */
export const isCloneable = (report: ReadyMadeReport) =>
  !report.keep && !isFixed(report) && report.untracked.length === 0;
