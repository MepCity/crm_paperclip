import type { FieldDataType, FieldValue, JsonObject } from "./contract";
import type { SubformRowChange } from "./subform";

export type HistorySource =
  | "manual"
  | "api"
  | "import"
  | "webform"
  | "calendar_booking"
  | "cadence"
  | "journey"
  | "recurrence"
  | "portal"
  | "automation"
  | "blueprint"
  /** A macro the actor ran (ADR 0055). */
  | "macro"
  /** Code an administrator wrote, with the rights of the person named as the actor. */
  | "function";
export type HistoryEventKind =
  | "record_created"
  | "fields_updated"
  | "record_deleted"
  | "related_record_added"
  | "related_record_removed"
  | "note_added"
  | "attachment_added"
  | "attachment_deleted"
  | "records_merged"
  | "record_converted"
  | "record_restored"
  /** The payload names the source, and the rule or the reason. */
  | "record_locked"
  | "record_unlocked"
  /** The payload names who was given the record (`given`) and who lost it (`taken`). */
  | "record_shared"
  | "record_share_revoked"
  /** A step of an approval or review; the payload names the process and the action. */
  | "approval_action"
  /** A step in a blueprint: entered, moved on, completed or left; the payload has the states. */
  | "blueprint_action";
export interface HistoryRef {
  module: string;
  recordId: string;
  name?: string | null;
}
export interface HistoryChange {
  apiName: string;
  label: string;
  dataType: FieldDataType;
  /** The number is shown with a percent sign. */
  percent?: true;
  old: FieldValue;
  new: FieldValue;
  /** Rows of a subform that were added, taken out, changed or moved; then the values are empty. */
  rows?: readonly SubformRowChange[];
  oldDisplay: string | null;
  newDisplay: string | null;
}
export interface RecordHistoryEvent {
  id: string;
  schemaVersion: 1;
  stream: HistoryRef;
  subject: HistoryRef;
  kind: HistoryEventKind;
  actor: { id: string; name: string };
  occurredAt: string;
  sequence: number;
  operationId: string;
  ordinal: number;
  source: HistorySource;
  mechanism: string | null;
  changes: readonly HistoryChange[];
  payload: JsonObject | null;
}
export interface RecordHistoryQuery {
  perPage: number;
  pageToken?: string | null;
  modules?: readonly string[];
  actorId?: string | null;
  from?: string | null;
  to?: string | null;
  sources?: readonly HistorySource[];
}
export interface RecordHistoryPage {
  events: readonly RecordHistoryEvent[];
  nextPageToken: string | null;
  moreRecords: boolean;
}
export interface RecordHistoryService {
  list(module: string, recordId: string, query: RecordHistoryQuery): Promise<RecordHistoryPage>;
}
