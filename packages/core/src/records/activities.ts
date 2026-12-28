import { errorText, ValidationError } from "../errors";
import { addDays, startOfZonedDay, zonedDay } from "../format";
import { APPOINTMENTS } from "./booking";
import type {
  ActivityFilterValue,
  ActivityKind,
  ActivitySummary,
  ModuleApiName,
  RecordData,
} from "./contract";
import { isJsonArray } from "./json";
import { isMadeModule } from "./made-modules";

export const activityRules: Readonly<Record<string, { kind: ActivityKind; dateField: string }>> = {
  Tasks: { kind: "task", dateField: "Due_Date" },
  Events: { kind: "meeting", dateField: "Start_DateTime" },
  Calls: { kind: "call", dateField: "Call_Start_Time" },
  [APPOINTMENTS]: { kind: "appointment", dateField: "Appointment_Start_Time" },
};
export const activityParentModules = new Set([
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Cases",
  "Solutions",
  "Quotes",
  "Sales_Orders",
  "Purchase_Orders",
  "Invoices",
  "Vendors",
  "Partner_Companies",
  "Projects",
]);

/** Whether tasks, meetings and calls can belong to a record of the module. */
export const isActivityParent = (module: string): boolean =>
  activityParentModules.has(module) || isMadeModule(module);

/** Shared parent identity matching for activity reads and cascading deletion. */
export function activityParentIds(module: ModuleApiName, record: RecordData): string[] {
  return isActivityParent(module) ? activityLinkIds(module, record) : [];
}

/** The records of `module` an activity names in Who_Id / What_Id or is made for, whatever the module. */
export function activityLinkIds(module: ModuleApiName, record: RecordData): string[] {
  const ids = new Set<string>();
  for (const field of ["Who_Id", "What_Id", "Appointment_For"]) {
    const ref = record.fields[field];
    if (
      ref &&
      typeof ref === "object" &&
      !isJsonArray(ref) &&
      ref.module === module &&
      typeof ref.id === "string"
    )
      ids.add(ref.id);
  }
  return [...ids];
}

const ALL_DAY_FIELDS = new Set(["Start_DateTime", "End_DateTime"]);

/** An all-day event keeps its day as UTC midnight, so the day reads the same in every zone. */
export function isAllDayValue(record: RecordData, field: string): boolean {
  return record.fields.All_day === true && ALL_DAY_FIELDS.has(field);
}

/** The instant a stored date-time stands for; an all-day event spans whole days of the zone. */
export function storedInstant(
  record: RecordData,
  field: string,
  value: string,
  timeZone: string,
): number {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || !isAllDayValue(record, field)) return parsed;
  const day = new Date(parsed).toISOString().slice(0, 10);
  return startOfZonedDay(field === "End_DateTime" ? addDays(day, 1) : day, timeZone);
}

export function activityState(
  module: ModuleApiName,
  record: RecordData,
  now: Date,
  timeZone = "UTC",
): "open" | "closed" {
  if (module === "Tasks") return record.fields.Status === "Completed" ? "closed" : "open";
  if (module === "Events") {
    const end = record.fields.End_DateTime;
    return typeof end === "string" &&
      storedInstant(record, "End_DateTime", end, timeZone) > now.getTime()
      ? "open"
      : "closed";
  }
  if (module === "Calls") {
    return ["Scheduled", "Overdue"].includes(String(record.fields.Outgoing_Call_Status ?? ""))
      ? "open"
      : "closed";
  }
  if (module === APPOINTMENTS)
    return ["Scheduled", "Overdue"].includes(String(record.fields.Status ?? ""))
      ? "open"
      : "closed";
  return "closed";
}
export function activityDate(module: ModuleApiName, record: RecordData): string | null {
  const rule = activityRules[module];
  const value = rule ? record.fields[rule.dateField] : null;
  if (typeof value !== "string" || value === "") return null;
  return isAllDayValue(record, rule?.dateField ?? "") ? value.slice(0, 10) : value;
}
export function validateActivityFilter(value: unknown): asserts value is ActivityFilterValue {
  const fail = (): never => {
    throw new ValidationError({
      activityFilter: [errorText("validActivityFilter", "Choose a valid activity filter.")],
    });
  };
  if (!value || typeof value !== "object" || Array.isArray(value)) fail();
  const filter = value as Record<string, unknown>;
  if (filter.choice === "activity_due") {
    if (
      Object.keys(filter).length !== 2 ||
      typeof filter.range !== "string" ||
      !["today", "tomorrow", "next_7_days", "today_overdue"].includes(String(filter.range))
    )
      fail();
  } else if (
    Object.keys(filter).length !== 1 ||
    typeof filter.choice !== "string" ||
    !["without_open_activity", "overdue", "without_any_activity", "activity_done"].includes(
      String(filter.choice),
    )
  )
    fail();
}
export interface LinkedActivity extends ActivitySummary {
  state: "open" | "closed";
}
export function matchesActivityFilter(
  activities: readonly LinkedActivity[],
  filter: ActivityFilterValue,
  now: Date,
  timeZone = "UTC",
): boolean {
  if (filter.choice === "without_any_activity") return activities.length === 0;
  if (filter.choice === "without_open_activity")
    return !activities.some((activity) => activity.state === "open");
  if (filter.choice === "activity_done")
    return activities.some((activity) => activity.state === "closed");
  const today = zonedDay(now, timeZone);
  return activities.some((activity) => {
    if (activity.state !== "open" || activity.date === null) return false;
    // A date without a clock (task, all-day meeting) is that day in every zone.
    const date = /^\d{4}-\d{2}-\d{2}$/.test(activity.date)
      ? activity.date
      : zonedDay(new Date(activity.date), timeZone);
    if (filter.choice === "overdue") return date < today;
    if (filter.choice !== "activity_due") return false;
    switch (filter.range) {
      case "today":
        return date === today;
      case "tomorrow":
        return date === addDays(today, 1);
      case "next_7_days":
        return date > today && date <= addDays(today, 7);
      case "today_overdue":
        return date <= today;
      default:
        return false;
    }
  });
}
export function selectActivitySummary(
  activities: readonly LinkedActivity[],
): ActivitySummary | undefined {
  const priority = { task: 0, meeting: 1, call: 2, appointment: 3 };
  const time = (activity: LinkedActivity) =>
    activity.date === null ? Number.POSITIVE_INFINITY : Date.parse(activity.date);
  const selected = activities
    .filter((activity) => activity.state === "open")
    .sort((a, b) => {
      const left = time(a),
        right = time(b);
      return (left === right ? 0 : left < right ? -1 : 1) || priority[a.kind] - priority[b.kind];
    })[0];
  return selected
    ? { kind: selected.kind, activityId: selected.activityId, date: selected.date }
    : undefined;
}
