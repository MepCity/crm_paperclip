import { activityRules } from "../activities";
import type { FieldValue, RecordData } from "../contract";
import type { HistoryEventKind, RecordHistoryEvent } from "../history";
import { isMultiLookup, linkedRefs } from "../multi-lookup";
import type { FixtureModuleStore } from "./hooks";
import type { FixtureModuleBundle } from "./registry";

/** Modules whose links already reach their parents' timelines in their own way. */
const OWN_PARENT_HISTORY = new Set(["Notes", "Attachments"]);

/** The records of `module` that a lookup or a multi-select lookup names. */
function targetIds(value: FieldValue | undefined, module: string): readonly string[] {
  const ids = Array.isArray(value)
    ? linkedRefs(value).map((ref) => targetId(ref, module))
    : [targetId(value, module)];
  return ids.filter((id) => id !== null);
}
function targetId(value: FieldValue | undefined, module: string): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const ref = value as { module?: unknown; id?: unknown };
  if (typeof ref.id !== "string" || !ref.id) return null;
  return ref.module === undefined || ref.module === module ? ref.id : null;
}

/**
 * ADR 0006 §1 link/unlink: a record that comes to point at a parent through a lookup (a contact
 * of an account, a deal of a contact) is "added" on that parent's timeline; one that stops
 * pointing at it, or is deleted, is "removed". Reparenting removes from the old parent and adds
 * to the new one. Activities, notes and attachments keep their own parent events. A conversion adds
 * the records it creates; reused targets leave their real field changes only (ADR 0006 §1).
 */
export function lookupRelationHistory(
  before: Map<string, FixtureModuleStore>,
  after: Map<string, FixtureModuleStore>,
  direct: readonly RecordHistoryEvent[],
  bundles: Readonly<Record<string, FixtureModuleBundle>>,
  commit: Pick<RecordHistoryEvent, "actor" | "occurredAt" | "sequence" | "source">,
  operationId: string,
  firstOrdinal: number,
): RecordHistoryEvent[] {
  const events: RecordHistoryEvent[] = [];
  for (const event of direct) {
    const module = event.subject.module;
    if (event.stream.module !== module || event.stream.recordId !== event.subject.recordId)
      continue;
    if (activityRules[module] || OWN_PARENT_HISTORY.has(module)) continue;
    const bundle = bundles[module];
    if (!bundle || bundle.childModule || bundle.readOnly) continue;
    const old: RecordData | undefined = before.get(module)?.records.get(event.subject.recordId);
    const next: RecordData | undefined = after.get(module)?.records.get(event.subject.recordId);
    if (event.mechanism === "convert" && old) continue;
    for (const field of bundle.metadata.fields) {
      const target =
        field.dataType === "lookup" || isMultiLookup(field) ? field.lookup?.module : undefined;
      if (!target) continue;
      const targetBundle = bundles[target];
      if (!targetBundle || targetBundle.childModule || targetBundle.readOnly) continue;
      const was = old ? targetIds(old.fields[field.apiName], target) : [];
      const now = next ? targetIds(next.fields[field.apiName], target) : [];
      const append = (parentId: string, kind: HistoryEventKind) => {
        // A record never appears on its own timeline as related to itself.
        if (target === module && parentId === event.subject.recordId) return;
        if (!(after.get(target) ?? before.get(target))?.records.has(parentId)) return;
        events.push({
          id: globalThis.crypto.randomUUID(),
          schemaVersion: 1,
          stream: { module: target, recordId: parentId },
          subject: { module, recordId: event.subject.recordId },
          kind,
          ...commit,
          operationId,
          ordinal: firstOrdinal + events.length,
          mechanism: event.mechanism,
          changes: [],
          payload: { field: field.apiName },
        });
      };
      for (const id of was) if (!now.includes(id)) append(id, "related_record_removed");
      for (const id of now) if (!was.includes(id)) append(id, "related_record_added");
    }
  }
  return events;
}
