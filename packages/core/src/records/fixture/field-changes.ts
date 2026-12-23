import type { OrgContext } from "../../tenancy/types";
import type { FieldValue } from "../contract";
import { openRecordStore, readyStore } from "./open-store";

export interface FieldChange {
  /** Instant of the change. */
  at: string;
  old: FieldValue;
  new: FieldValue;
}
export interface FieldChanges {
  /** The timeline goes back to the creation of the record, so no earlier change is missing. */
  complete: boolean;
  /** Oldest first. */
  changes: readonly FieldChange[];
}

/**
 * Every change of one field that the timelines of a module hold, by record. There is no access
 * check here: the caller asks for a field this person may see and uses only records they may read.
 */
export async function recordFieldChanges(
  ctx: OrgContext,
  module: string,
  field: string,
): Promise<ReadonlyMap<string, FieldChanges>> {
  await openRecordStore(ctx);
  const found = new Map<
    string,
    { complete: boolean; changes: (FieldChange & { sequence: number })[] }
  >();
  for (const event of readyStore(ctx, () => new Date())?.history.values() ?? []) {
    const { module: of, recordId } = event.subject;
    if (of !== module || event.stream.recordId !== recordId) continue;
    const change = event.changes.find((item) => item.apiName === field);
    if (!change && event.kind !== "record_created") continue;
    const entry = found.get(recordId) ?? { complete: false, changes: [] };
    found.set(recordId, entry);
    if (event.kind === "record_created") entry.complete = true;
    if (change)
      entry.changes.push({
        at: event.occurredAt,
        old: change.old,
        new: change.new,
        sequence: event.sequence,
      });
  }
  for (const { changes } of found.values())
    changes.sort((a, b) => a.sequence - b.sequence || a.at.localeCompare(b.at));
  return found;
}
