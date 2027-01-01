import { randomUUID } from "node:crypto";
import { LAST_ACTIVITY_TIME } from "../../activity-automation/record-activity";
import { storedValue } from "../checkboxes";
import { isCommentList, recordComments } from "../comments";
import type {
  FieldDefinition,
  FieldValue,
  JsonObject,
  ModuleRecordReference,
  RecordData,
} from "../contract";
import { fileNames, isFileField } from "../files";
import type {
  HistoryChange,
  HistoryEventKind,
  HistorySource,
  RecordHistoryEvent,
} from "../history";
import { LOCK_FIELD } from "../locking";
import { isMultiLookup, linkedRefs } from "../multi-lookup";
import { isPicklistHistoryModule } from "../picklist-history";
import { sameValue } from "../same-value";
import { rowChanges, type SubformRow } from "../subform";
import type { FixtureModuleStore } from "./hooks";
import type { FixtureModuleBundle } from "./registry";
import { changedKeys } from "./versioned-map";

const audit = new Set([
  "id",
  "Created_By",
  "Created_Time",
  "Modified_By",
  "Modified_Time",
  LAST_ACTIVITY_TIME,
  // Locks have entries of their own.
  LOCK_FIELD,
]);
function comparable(value: FieldValue): unknown {
  if (Array.isArray(value)) return value.map(comparable);
  if (value && typeof value === "object") {
    if ("module" in value && "id" in value) return [value.module, value.id];
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, comparable((value as Record<string, FieldValue>)[key] ?? null)]),
    );
  }
  return value;
}
function display(value: FieldValue, field: FieldDefinition): string | null {
  if (value === null) return null;
  const option = (item: unknown) =>
    field.picklist?.find((candidate) => candidate.storedValue === item)?.displayValue ??
    String(item);
  if (field.dataType === "multiselectpicklist" && Array.isArray(value))
    return value.map(option).join(", ");
  if (isMultiLookup(field))
    return linkedRefs(value)
      .map((ref) => ref.name ?? ref.id)
      .join(", ");
  if (isFileField(field)) return fileNames(value);
  // The newest comment is what a change of the list added.
  if (isCommentList(field)) return recordComments(value).at(-1)?.text ?? null;
  if (typeof value === "object") {
    if ("module" in value && "id" in value) return String(value.name ?? value.id);
    return JSON.stringify(value);
  }
  return option(value);
}
export function historyChanges(
  bundle: FixtureModuleBundle,
  before: RecordData,
  after: RecordData,
  snapshot: (value: FieldValue, previous: boolean) => FieldValue = (value) => value,
): HistoryChange[] {
  return bundle.metadata.fields.flatMap((field): HistoryChange[] => {
    if (audit.has(field.apiName)) return [];
    const old = storedValue(field, before.fields[field.apiName]);
    const next = storedValue(field, after.fields[field.apiName]);
    if (!field.subform && sameValue(comparable(old), comparable(next))) return [];
    if (field.subform) {
      // Cell by cell: a row may have a column named `module`, which makes it no link.
      const cells = (row: SubformRow) =>
        Object.fromEntries(Object.entries(row).map(([name, cell]) => [name, comparable(cell)]));
      const rows = rowChanges(field, old, next, (a, b) => sameValue(cells(a), cells(b)));
      if (!rows.length) return [];
      const told = { old: null, new: null, oldDisplay: null, newDisplay: null, rows };
      return [{ apiName: field.apiName, label: field.label, dataType: field.dataType, ...told }];
    }
    return [
      {
        apiName: field.apiName,
        label: field.label,
        dataType: field.dataType,
        ...(field.percent ? { percent: true as const } : {}),
        old: snapshot(old, true),
        new: snapshot(next, false),
        oldDisplay: display(snapshot(old, true), field),
        newDisplay: display(snapshot(next, false), field),
      },
    ];
  });
}

/** Typed operation seam for later child/convert/restore coordinators. */
export interface FixtureHistoryOperation {
  module: string;
  recordId?: string;
  kind?: HistoryEventKind;
  mechanism: string;
  operationId?: string;
  /** Details kept with the entry of the written record. */
  payload?: JsonObject;
}
export function historyBatch(
  before: Map<string, FixtureModuleStore>,
  after: Map<string, FixtureModuleStore>,
  bundles: Readonly<Record<string, FixtureModuleBundle>>,
  operation: FixtureHistoryOperation,
  commit: {
    sequence: number;
    occurredAt: string;
    actor: { id: string; name: string };
    source: HistorySource;
  },
): RecordHistoryEvent[] {
  const operationId = operation.operationId ?? randomUUID();
  const events: RecordHistoryEvent[] = [];
  for (const [module, store] of after) {
    if (module !== "DealHistory" && isPicklistHistoryModule(module)) continue;
    const bundle = bundles[module];
    if (!bundle) throw new Error("Missing module history metadata.");
    // Recycle-bin transitions include the entire graph; other child history stays separate.
    const lifecycle = operation.mechanism === "delete" || operation.mechanism === "restore";
    if (!lifecycle && (bundle.childModule || bundle.readOnly)) continue;
    const previous = before.get(module);
    if (!previous) throw new Error("Missing staged module.");
    if (previous === store) continue;
    for (const id of changedKeys(previous.records, store.records) ??
      new Set([...previous.records.keys(), ...store.records.keys()])) {
      const old = previous.records.get(id);
      const next = store.records.get(id);
      if (old === next) continue;
      if (operation.kind === "records_merged" && module === operation.module && !next) continue;
      if (
        old &&
        next &&
        sameValue(old, next) &&
        !(operation.kind && module === operation.module && id === operation.recordId)
      )
        continue;
      const changes =
        old && next
          ? historyChanges(bundle, old, next, function named(value, previous): FieldValue {
              // Links to records in the recycle bin did not change and are not told.
              if (Array.isArray(value) && value.length && linkedRefs(value).length === value.length)
                return linkedRefs(value)
                  .filter(({ module, id }) =>
                    (previous ? before : after).get(module)?.records.has(id),
                  )
                  .map((ref) => named(ref, previous) as ModuleRecordReference);
              if (
                !value ||
                typeof value !== "object" ||
                !("module" in value) ||
                !("id" in value) ||
                typeof value.module !== "string" ||
                typeof value.id !== "string"
              )
                return value;
              const targetBundle = bundles[value.module];
              const target = (previous ? before : after).get(value.module)?.records.get(value.id);
              const name =
                targetBundle && target ? target.fields[targetBundle.displayNameField] : undefined;
              return {
                module: value.module,
                id: value.id,
                ...(typeof name === "string"
                  ? { name }
                  : typeof value.name === "string"
                    ? { name: value.name }
                    : {}),
              };
            })
          : [];
      const kind =
        module === operation.module && id === operation.recordId && operation.kind
          ? operation.kind
          : !old
            ? operation.mechanism === "restore"
              ? "record_restored"
              : "record_created"
            : !next
              ? "record_deleted"
              : "fields_updated";
      if (kind === "fields_updated" && changes.length === 0) continue;
      const ref = { module, recordId: id };
      events.push({
        id: randomUUID(),
        schemaVersion: 1,
        stream: ref,
        subject: ref,
        kind,
        ...commit,
        operationId,
        ordinal: events.length,
        mechanism: operation.mechanism,
        changes,
        payload:
          module === operation.module && (!operation.recordId || id === operation.recordId)
            ? (operation.payload ?? null)
            : null,
      });
    }
  }
  return events;
}
