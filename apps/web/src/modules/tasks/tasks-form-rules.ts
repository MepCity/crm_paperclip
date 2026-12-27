import type { FieldValue, ModuleMetadata } from "@crm/core/records";
import type { FormRules } from "@/components/records/form/form-model";

export const TASKS_FORM_CREATE_TITLE = "Create Task";
export const TASKS_FORM_EDIT_TITLE = "Edit Task";

export const TASKS_FORM_STATUS_DEFAULT = "Not Started";
export const TASKS_FORM_PRIORITY_DEFAULT = "High";

/** Fields the exported layout carries but the create form never paints (`activities-form.md`). */
export const TASKS_FORM_OMITTED_FIELDS = [
  "Created_By",
  "Modified_By",
  "Created_Time",
  "Modified_Time",
  "Closed_Time",
  "Last_Activity_Time",
  "Tag",
  "id",
  // Entered in the plan of the project, where the milestones and the other tasks are known.
  "Start_Date__s",
  "Milestone__s",
] as const;

/**
 * Create defaults: Status is the first status option and Priority is High. The Who and What
 * type selectors default to Contact and Account through the lookup's first target module.
 */
export function buildTasksFormDefaults(metadata?: ModuleMetadata): Record<string, FieldValue> {
  const pick = (apiName: string, fallback: string) => {
    const options = metadata?.fields.find((f) => f.apiName === apiName)?.picklist;
    const wanted = options?.find((o) => o.storedValue === fallback);
    return wanted?.storedValue ?? options?.[0]?.storedValue ?? fallback;
  };
  return {
    Status: pick("Status", TASKS_FORM_STATUS_DEFAULT),
    Priority: pick("Priority", TASKS_FORM_PRIORITY_DEFAULT),
  };
}

export const TASKS_FORM_INFORMATION_COLUMNS = [
  [
    "Owner",
    "Send_Notification_Email",
    "Subject",
    "Due_Date",
    "Who_Id",
    "What_Id",
    "Status",
    "Priority",
    "Recurring_Activity",
    "Remind_At",
  ],
] as const;

const legacyTaskOrder: readonly string[] = [
  "Owner",
  "Subject",
  "Due_Date",
  "Who_Id",
  "What_Id",
  "Status",
  "Priority",
  "Send_Notification_Email",
  "Remind_At",
  "Recurring_Activity",
];

function taskLayoutColumns(section: ModuleMetadata["layout"][number]) {
  const [column] = section.columns;
  if (section.label !== "Task Information" || section.columns.length !== 1 || !column)
    return section.columns;
  const standard = column.filter((name) => legacyTaskOrder.includes(name));
  const legacy = legacyTaskOrder.filter((name) => column.includes(name));
  if (standard.some((name, index) => name !== legacy[index])) return section.columns;

  // Reorder the stock fields in their existing slots. Administrator placements stay in place.
  const order = TASKS_FORM_INFORMATION_COLUMNS[0].filter((name) => standard.includes(name));
  let next = 0;
  return [column.map((name) => (legacyTaskOrder.includes(name) ? (order[next++] ?? name) : name))];
}

export const tasksFormRules: FormRules = {
  owner: "Owner",
  initialFocus: false,
  textSuggestions: { Subject: ["Email", "Call", "Meeting", "Send Letter", "Product Demo"] },
  omitted: TASKS_FORM_OMITTED_FIELDS,
  layoutColumns: taskLayoutColumns,
  fieldLabelKeys: { Who_Id: "recordUi.form.taskName", What_Id: "recordUi.form.taskRelatedTo" },
  sectionLabelKeys: { "Description Information": "recordUi.form.taskDescription" },
  subduedToggles: ["Recurring_Activity"],
  defaultValues: buildTasksFormDefaults,
};
