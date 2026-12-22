import { activityRules } from "../activities";
import type { FieldValue, RecordData } from "../contract";
import type { HistoryEventKind, RecordHistoryEvent } from "../history";
import type { FixtureModuleStore } from "./hooks";
import type { FixtureModuleBundle } from "./registry";

/** ADR 0006 §1: a conversion leaves reused targets with their real field changes only. */
const NO_RELATION_EVENTS = new Set(["convert"]);

/** Modules whose links already reach their parents' timelines in their own way. */
const OWN_PARENT_HISTORY = new Set(["Notes", "Attachments"]);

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
 * to the new one. Activities, notes and attachments keep their own parent events.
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
    if (event.mechanism && NO_RELATION_EVENTS.has(event.mechanism)) continue;
    const bundle = bundles[module];
    if (!bundle || bundle.childModule || bundle.readOnly) continue;
    const old: RecordData | undefined = before.get(module)?.records.get(event.subject.recordId);
    const next: RecordData | undefined = after.get(module)?.records.get(event.subject.recordId);
    for (const field of bundle.metadata.fields) {
      const target = field.dataType === "lookup" ? field.lookup?.module : undefined;
      if (!target) continue;
      const targetBundle = bundles[target];
      if (!targetBundle || targetBundle.childModule || targetBundle.readOnly) continue;
      const was = old ? targetId(old.fields[field.apiName], target) : null;
      const now = next ? targetId(next.fields[field.apiName], target) : null;
      if (was === now) continue;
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
      if (was) append(was, "related_record_removed");
      if (now) append(now, "related_record_added");
    }
  }
  return events;
}
