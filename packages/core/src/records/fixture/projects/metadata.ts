import type {
  FieldDefinition,
  LayoutSection,
  ListView,
  ModuleMetadata,
  PicklistOption,
} from "../../contract";
import {
  MILESTONES,
  PROJECT_STATUSES,
  PROJECT_TEMPLATES,
  PROJECTS,
  TIME_LOGS,
} from "../../projects";

type Extra = Partial<FieldDefinition> & { quick?: true; hidden?: true };
type Row = readonly [string, string, FieldDefinition["dataType"], Extra?];

const options = (values: readonly string[]): readonly PicklistOption[] =>
  values.map((value) => ({ displayValue: value, storedValue: value }));

function field([apiName, label, dataType, extra = {}]: Row): FieldDefinition {
  const { quick, hidden, ...rest } = extra;
  const entered = !rest.readOnly;
  return {
    apiName,
    label,
    dataType,
    required: false,
    readOnly: false,
    unique: false,
    massUpdate: false,
    views: {
      view: !hidden,
      create: entered && !hidden,
      edit: entered && !hidden,
      quickCreate: quick === true,
    },
    ...rest,
  };
}
const system = (row: Row): FieldDefinition => ({
  ...field(row),
  views: { view: row[0] !== "Locked__s", create: false, edit: false, quickCreate: false },
});
const RECORD_ROWS = [
  ["Created_By", "Created By", "ownerlookup", { maxLength: 120 }],
  ["Modified_By", "Modified By", "ownerlookup", { maxLength: 120 }],
  ["Created_Time", "Created Time", "datetime", { maxLength: 120 }],
  ["Modified_Time", "Modified Time", "datetime", { maxLength: 120 }],
] as const satisfies readonly Row[];
const lookup = (module: string): Extra => ({ maxLength: 120, lookup: { module } });

const section = (
  label: string,
  left: readonly string[],
  right?: readonly string[],
): LayoutSection => ({
  label,
  columnCount: right ? 2 : 1,
  columns: right ? [left, right] : [left],
  fields: [...left, ...(right ?? [])],
});

export const projectsMetadata: ModuleMetadata = {
  apiName: PROJECTS,
  singularLabel: "Project",
  pluralLabel: "Projects",
  businessCardFields: [],
  fields: [
    field(["Owner", "Project Owner", "ownerlookup", { maxLength: 120 }]),
    field([
      "Project_Name",
      "Project Name",
      "text",
      { required: true, maxLength: 120, quick: true },
    ]),
    field(["Account_Name", "Account Name", "lookup", { ...lookup("Accounts"), quick: true }]),
    field(["Deal_Name", "Deal Name", "lookup", { ...lookup("Deals"), quick: true }]),
    field([
      "Status",
      "Status",
      "picklist",
      {
        maxLength: 120,
        massUpdate: true,
        quick: true,
        picklist: options(PROJECT_STATUSES),
        defaultValue: PROJECT_STATUSES[0],
      },
    ]),
    field(["Start_Date", "Start Date", "date", { maxLength: 20, massUpdate: true, quick: true }]),
    field(["End_Date", "End Date", "date", { maxLength: 20, massUpdate: true, quick: true }]),
    field(["Members", "Members", "ownerlookup", { acceptsJsonArray: true }]),
    field(["Progress", "Progress (%)", "integer", { readOnly: true, maxLength: 3 }]),
    field(["Budget", "Budget", "currency", { maxLength: 16, massUpdate: true }]),
    field(["Budgeted_Hours", "Budgeted Hours", "double", { maxLength: 9, massUpdate: true }]),
    field(["Logged_Hours", "Logged Hours", "double", { readOnly: true, maxLength: 12 }]),
    field(["Billable_Hours", "Billable Hours", "double", { readOnly: true, maxLength: 12 }]),
    field(["Description", "Description", "textarea", { maxLength: 32000, massUpdate: true }]),
    ...RECORD_ROWS.map(system),
    system(["Tag", "Tag", "text", { maxLength: 2000 }]),
    system(["id", "Record Id", "bigint", { readOnly: true, maxLength: 18 }]),
    system(["Locked__s", "Locked", "boolean", { readOnly: true, maxLength: 5 }]),
    system(["Last_Activity_Time", "Last Activity Time", "datetime", { maxLength: 120 }]),
  ],
  layout: [
    section(
      "Project Information",
      ["Owner", "Project_Name", "Account_Name", "Deal_Name", "Members", "Created_By", "Tag", "id"],
      [
        "Status",
        "Start_Date",
        "End_Date",
        "Progress",
        "Modified_By",
        "Created_Time",
        "Modified_Time",
        "Last_Activity_Time",
      ],
    ),
    section("Budget Information", ["Budget", "Budgeted_Hours"], ["Logged_Hours", "Billable_Hours"]),
    section("Description Information", ["Description"]),
  ],
};

const COLUMNS = [
  "Project_Name",
  "Status",
  "Progress",
  "Start_Date",
  "End_Date",
  "Account_Name",
  "Owner",
] as const;
const view = (id: string, name: string, criteria: ListView["criteria"]): ListView => ({
  id,
  name,
  systemDefined: true,
  isDefault: id === "all-projects",
  columns: [...COLUMNS],
  criteria,
  sort: null,
});
export const projectsViews: readonly ListView[] = [
  view("all-projects", "All Projects", null),
  view("active-projects", "Active Projects", {
    field: "Status",
    comparator: "equal",
    value: "Active",
  }),
  view("completed-projects", "Completed Projects", {
    field: "Status",
    comparator: "equal",
    value: "Completed",
  }),
  view("my-projects", "My Projects", {
    field: "Owner",
    comparator: "equal",
    value: { token: "CURRENTUSER" },
  }),
  view("all-locked-projects", "All Locked Projects", {
    field: "Locked__s",
    comparator: "equal",
    value: true,
  }),
];

/** Rows of a project have no page, so one section holds everything they have. */
function rowModule(
  apiName: string,
  singularLabel: string,
  pluralLabel: string,
  rows: readonly Row[],
): { metadata: ModuleMetadata; views: readonly ListView[] } {
  const fields = [
    ...rows.map(field),
    ...RECORD_ROWS.map(system),
    system(["id", "Record Id", "bigint", { readOnly: true, maxLength: 18 }]),
  ];
  const names = fields.map((item) => item.apiName);
  return {
    metadata: {
      apiName,
      singularLabel,
      pluralLabel,
      businessCardFields: [],
      fields,
      layout: [section(singularLabel, names)],
    },
    views: [
      {
        id: `all-${apiName.toLowerCase().replaceAll("_", "-")}`,
        name: `All ${pluralLabel}`,
        systemDefined: true,
        isDefault: true,
        columns: rows
          .filter(([, , , extra]) => !extra?.hidden)
          .map(([name]) => name)
          .slice(0, 6),
        criteria: null,
        sort: null,
      },
    ],
  };
}

export const milestones = rowModule(MILESTONES, "Milestone", "Milestones", [
  ["Milestone_Name", "Milestone Name", "text", { required: true, maxLength: 120 }],
  ["Project", "Project", "lookup", { required: true, ...lookup(PROJECTS) }],
  ["Due_Date", "Due Date", "date", { maxLength: 20 }],
  ["Sequence", "Order", "integer", { maxLength: 6 }],
]);

export const timeLogs = rowModule(TIME_LOGS, "Time Record", "Time Records", [
  ["Task", "Task", "lookup", { required: true, ...lookup("Tasks") }],
  ["Project", "Project", "lookup", { ...lookup(PROJECTS), readOnly: true }],
  ["Member", "Person", "ownerlookup", { required: true, maxLength: 120 }],
  ["Log_Date", "Date", "date", { required: true, maxLength: 20 }],
  ["Minutes", "Duration (Minutes)", "integer", { required: true, maxLength: 4 }],
  ["Billable", "Billable", "boolean", { maxLength: 5 }],
  ["Note", "Note", "textarea", { maxLength: 2000 }],
]);

export const projectTemplates = rowModule(
  PROJECT_TEMPLATES,
  "Project Template",
  "Project Templates",
  [
    ["Template_Name", "Template Name", "text", { required: true, maxLength: 120 }],
    ["Description", "Description", "textarea", { maxLength: 2000 }],
    ["Budgeted_Hours", "Budgeted Hours", "double", { maxLength: 9 }],
    ["Milestones", "Milestones", "text", { acceptsJsonArray: true }],
    ["Tasks", "Tasks", "text", { acceptsJsonArray: true }],
  ],
);
