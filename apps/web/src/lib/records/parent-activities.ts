import type {
  Criteria,
  FieldValue,
  ModuleApiName,
  ModuleRecordReference,
  RecordData,
} from "@crm/core/records";
import { APPOINTMENT_PARENTS, APPOINTMENTS } from "@crm/core/records/booking";
import { isMadeModule } from "@crm/core/records/made-modules";
import { anyOf } from "./any-of";

export type ActivityKind = "task" | "meeting" | "call" | "appointment";
export interface ParentActivityRow {
  id: string;
  subject: string;
  href: string;
  dateText: string | null;
  /** Raw ISO sort date (due date, start or call start); null when the activity has none. */
  date: string | null;
  ownerName: string | null;
  /** Contact (Who_Id) the activity is with, when it names one. */
  contactName?: string | null;
  details: readonly { label: string; value: string }[];
  /** The activity itself, for the fields a reader adds to the card. */
  record?: RecordData;
}
export interface ParentActivityCategory {
  kind: ActivityKind;
  count: number;
  rows: readonly ParentActivityRow[];
}

export type ActivityVariant = "open" | "closed";

export const ACTIVITY_MODULE: Record<ActivityKind, ModuleApiName> = {
  task: "Tasks",
  meeting: "Events",
  call: "Calls",
  appointment: APPOINTMENTS,
};

const ALWAYS_SHOWN: Record<ActivityKind, readonly string[]> = {
  task: ["Subject", "Due_Date", "Owner", "Who_Id"],
  meeting: ["Event_Title", "Start_DateTime", "End_DateTime", "Owner", "Who_Id"],
  call: ["Subject", "Call_Start_Time", "Call_Type", "Owner", "Who_Id"],
  appointment: ["Appointment_Name", "Appointment_Start_Time", "Owner", "Service_Name", "Status"],
};

/** Whether the cards show a field anyway, so that nobody has to add it. */
export const isShownInCards = (kind: ActivityKind, variant: ActivityVariant, field: string) =>
  ALWAYS_SHOWN[kind].includes(field) ||
  (kind === "task" &&
    (variant === "open" ? ["Status", "Priority"] : ["Closed_Time"]).includes(field));

const KINDS: readonly ActivityKind[] = ["task", "meeting", "call", "appointment"];

/** Rows whose lookup points at any of the records; the API takes one reference per condition. */
export function referenceCriteria(
  field: string,
  references: readonly ModuleRecordReference[],
): Criteria {
  const conditions = references.map(
    ({ module, id }): Criteria => ({ field, comparator: "equal", value: { module, id } }),
  );
  return conditions.length === 1 && conditions[0] ? conditions[0] : anyOf(conditions);
}

/** Modules an activity can be related to, with the field that names their records. */
export const RELATED_TO_PARENTS: Readonly<Record<string, string>> = {
  Accounts: "Account_Name",
  Deals: "Deal_Name",
  Campaigns: "Campaign_Name",
  Cases: "Subject",
  Solutions: "Solution_Title",
  Products: "Product_Name",
  Quotes: "Subject",
  Sales_Orders: "Subject",
  Purchase_Orders: "Subject",
  Invoices: "Subject",
  Vendors: "Vendor_Name",
  Partner_Companies: "Partner_Company_Name",
  Projects: "Project_Name",
};

/** Leads and Contacts link through Who_Id; every other parent through What_Id. */
export function parentActivityCriteria(
  parentModule: string,
  parentId: string,
  /** Records below the parent whose activities it shows too, such as an account's deals. */
  children: readonly ModuleRecordReference[] = [],
): Criteria | null {
  const field =
    parentModule === "Leads" || parentModule === "Contacts"
      ? "Who_Id"
      : Object.hasOwn(RELATED_TO_PARENTS, parentModule) || isMadeModule(parentModule)
        ? "What_Id"
        : null;
  if (!field) return null;
  return referenceCriteria(field, [{ module: parentModule, id: parentId }, ...children]);
}

/** The appointments of a customer; other records have none. */
export function parentAppointmentCriteria(module: string, id: string): Criteria | null {
  return (APPOINTMENT_PARENTS as readonly string[]).includes(module)
    ? referenceCriteria("Appointment_For", [{ module, id }])
    : null;
}

export interface BuildParentActivityCategoriesInput {
  records: Readonly<Record<ActivityKind, readonly RecordData[]>>;
  variant: ActivityVariant;
  now: Date;
  classify: (kind: ActivityKind, record: RecordData, now: Date) => ActivityVariant;
  recordPath: (kind: ActivityKind, id: string) => string;
  formatDate: (iso: string) => string;
  formatDateTime: (iso: string) => string;
  ownerName: (owner: FieldValue | undefined) => string | null;
  /** What a picklist value is called. */
  fieldValue?: (kind: ActivityKind, apiName: string, value: string) => string;
  fieldLabel?: (kind: ActivityKind, apiName: string) => string;
}

function text(value: FieldValue | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "object" && "name" in value && typeof value.name === "string") {
    return value.name || null;
  }
  return null;
}

const START_FIELD = {
  task: "Due_Date",
  meeting: "Start_DateTime",
  call: "Call_Start_Time",
  appointment: "Appointment_Start_Time",
} as const satisfies Record<ActivityKind, string>;

function sortDate(kind: ActivityKind, record: RecordData): string | null {
  return text(record.fields[START_FIELD[kind]]);
}

function dateText(
  kind: ActivityKind,
  record: RecordData,
  input: BuildParentActivityCategoriesInput,
): string | null {
  const start = sortDate(kind, record);
  if (!start) return null;
  if (kind === "task") return input.formatDate(start);
  if (kind === "call") return input.formatDateTime(start);
  const end = text(record.fields[kind === "appointment" ? "Appointment_End_Time" : "End_DateTime"]);
  if (record.fields.All_day === true) {
    // The stored day, without a clock: it reads the same in every zone.
    const first = input.formatDate(start.slice(0, 10));
    const last = end ? input.formatDate(end.slice(0, 10)) : first;
    return first === last ? first : `${first} – ${last}`;
  }
  if (!end) return input.formatDateTime(start);
  if (input.formatDate(start) === input.formatDate(end)) {
    const startText = input.formatDateTime(start);
    const endText = input.formatDateTime(end);
    // Same day: the end side shows the time only (the part after the date).
    const endTime = endText.startsWith(input.formatDate(end))
      ? endText.slice(input.formatDate(end).length).trim()
      : endText;
    return `${startText} – ${endTime}`;
  }
  return `${input.formatDateTime(start)} – ${input.formatDateTime(end)}`;
}

function detailPairs(
  kind: ActivityKind,
  record: RecordData,
  variant: ActivityVariant,
  input: BuildParentActivityCategoriesInput,
): { label: string; value: string }[] {
  const label = (apiName: string) =>
    input.fieldLabel?.(kind, apiName) ?? apiName.replace(/_/g, " ");
  const shown = (apiName: string) => {
    const value = text(record.fields[apiName]);
    return value && (input.fieldValue?.(kind, apiName, value) ?? value);
  };
  const pairs: [string, string | null][] = [];
  if (kind === "task") {
    if (variant === "open") {
      pairs.push([label("Status"), shown("Status")]);
      pairs.push([label("Priority"), shown("Priority")]);
    } else {
      const closed = text(record.fields.Closed_Time);
      pairs.push([label("Closed_Time"), closed ? input.formatDateTime(closed) : null]);
    }
  } else if (kind === "appointment") {
    pairs.push([label("Service_Name"), text(record.fields.Service_Name)]);
    pairs.push([label("Status"), shown("Status")]);
  } else if (kind === "call") {
    pairs.push([label("Call_Type"), shown("Call_Type")]);
  }
  return pairs.flatMap(([l, v]) => (v ? [{ label: l, value: v }] : []));
}

export function buildParentActivityCategories(
  input: BuildParentActivityCategoriesInput,
): ParentActivityCategory[] {
  return KINDS.map((kind) => {
    const matching = (input.records[kind] ?? []).filter(
      (record) => input.classify(kind, record, input.now) === input.variant,
    );
    const dir = input.variant === "closed" ? -1 : 1;
    const sorted = matching
      .map((record, index) => ({ record, index, date: sortDate(kind, record) }))
      .sort((a, b) => {
        if (a.date === null && b.date === null) return a.index - b.index;
        if (a.date === null) return 1;
        if (b.date === null) return -1;
        const cmp = a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
        return cmp * dir || a.index - b.index;
      });
    const subjectField =
      kind === "meeting" ? "Event_Title" : kind === "appointment" ? "Appointment_Name" : "Subject";
    const rows = sorted.map(
      ({ record }): ParentActivityRow => ({
        id: record.id,
        subject: text(record.fields[subjectField]) ?? "",
        href: input.recordPath(kind, record.id),
        dateText: dateText(kind, record, input),
        date: sortDate(kind, record),
        ownerName: input.ownerName(record.fields.Owner),
        contactName: text(record.fields.Who_Id),
        details: detailPairs(kind, record, input.variant, input),
        record,
      }),
    );
    return { kind, count: rows.length, rows };
  });
}
