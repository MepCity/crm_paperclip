import type { FieldValue, RecordData } from "../records/contract";
import type { RecordHistoryEvent } from "../records/history";
import type { EventWhen } from "./model";

/**
 * When a record came to meet the conditions of a plan: its newest values are taken back change by
 * change until it no longer meets them. Null when it happened another way than the plan asks for.
 * It reads what is stored, so every process and every repetition finds the same moment.
 */
export function eventMoment(
  record: RecordData,
  /** The changes of the record, the newest first. */
  history: readonly RecordHistoryEvent[],
  meets: (record: RecordData) => boolean,
  when: EventWhen,
): string | null {
  const created = String(record.fields.Created_Time ?? record.fields.Modified_Time ?? "");
  const changes = history.filter(
    (event) => event.kind === "fields_updated" && event.subject.recordId === record.id,
  );
  const fields: Record<string, FieldValue> = { ...record.fields };
  // Conditions on a value that the stored record does not have cannot be replayed.
  if (meets(record))
    for (const event of changes) {
      for (const change of event.changes) fields[change.apiName] = change.old;
      if (!meets({ ...record, fields })) return when === "create" ? null : event.occurredAt;
    }
  if (when !== "edit") return created || null;
  return changes.at(-1)?.occurredAt ?? null;
}
