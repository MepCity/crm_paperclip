import type { FieldValue, ModuleRecordReference } from "../records/contract";

export const LAST_ACTIVITY_TIME = "Last_Activity_Time";
export const RELATED_ACTIVITIES: ReadonlySet<string> = new Set(["Tasks", "Events", "Calls"]);

export interface ActivityTouch extends ModuleRecordReference {
  time: string;
}

export function isLaterActivity(time: string, previous: FieldValue | undefined): boolean {
  const before = typeof previous === "string" ? Date.parse(previous) : Number.NaN;
  return !Number.isFinite(before) || Date.parse(time) > before;
}
