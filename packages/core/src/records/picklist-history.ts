import type { FieldDataType, FieldDefinition } from "./contract";

export const HISTORY_PARENT = "Parent_Id";
export const HISTORY_MOVED_TO = "Moved_To__s";
export const HISTORY_DAYS = "Duration_Days";
export const HISTORY_HOURS = "Duration_Hours";

export function historyDurationDigits(
  field: Pick<FieldDefinition, "apiName" | "custom" | "dataType" | "readOnly" | "decimalPlaces">,
): number | undefined {
  return field.dataType === "double" &&
    field.readOnly &&
    !field.custom &&
    field.apiName === HISTORY_HOURS
    ? (field.decimalPlaces ?? 2)
    : undefined;
}

export const STAGE_HISTORY_COLUMNS = [
  "Stage",
  "Amount",
  "Probability",
  "Expected_Revenue",
  "Closing_Date",
  "Stage_Duration_Calendar_Days",
  "Modified_Time",
  "Modified_By",
] as const;

export const isPicklistHistoryModule = (module: string): boolean =>
  module === "DealHistory" || /^[A-Za-z][A-Za-z0-9_]*__History$/.test(module);

export const supportsPicklistHistory = (module: string, field: string, type: FieldDataType) =>
  type === "picklist" &&
  !["Attachments", "Tasks", "Calls", "Events", "Meetings"].includes(module) &&
  !isPicklistHistoryModule(module) &&
  !(module === "Deals" && field === "Stage");

export function historyApiName(label: string, taken: ReadonlySet<string>): string {
  const words = label
    .replaceAll(/[ıİ]/g, "i")
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .replaceAll(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  const base = /^[A-Za-z]/.test(words) ? words : `Picklist_${words}`;
  let name = `${base}__History`;
  for (let suffix = 2; taken.has(name.toLowerCase()); suffix++) name = `${base}_${suffix}__History`;
  return name;
}
