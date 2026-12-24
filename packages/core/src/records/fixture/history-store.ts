import type { RecordHistoryEvent } from "../history";

import type { RecordHistoryStore } from "../history-store";
import { sameValue } from "../same-value";
import { indexedRows, prepareIndex } from "./versioned-map";

const streamOf = ({ stream }: RecordHistoryEvent) => [`${stream.module}:${stream.recordId}`];
const operationOf = ({ operationId }: RecordHistoryEvent) => [operationId];
/** Makes the index that the next write asks, which takes a look at every event, before that. */
export const prepareHistory = (
  events: ReadonlyMap<string, RecordHistoryEvent>,
  pause: () => Promise<void> | undefined,
) => prepareIndex(events, "operation", operationOf, pause);

const noteIdOf = (event: RecordHistoryEvent) =>
  event.kind === "note_added" ? [event.subject.recordId] : [];
/** The entries that tell of an added note, of one note or of all or some. */
export function noteHistory(events: ReadonlyMap<string, RecordHistoryEvent>) {
  let entries: RecordHistoryEvent[] | undefined;
  const all = () => {
    entries ??= [...events.values()].filter((event) => event.kind === "note_added");
    return entries;
  };
  const of = (id: string) => indexedRows(events, "note", noteIdOf, id);
  return { of, all: (ids?: readonly string[]) => ids?.flatMap(of) ?? all() };
}

export function fixtureHistoryStore(events: Map<string, RecordHistoryEvent>): RecordHistoryStore {
  return {
    appendBatch(batch) {
      const staged = new Map<string, RecordHistoryEvent>();
      const operations = new Set(batch.map((event) => event.operationId));
      const known = [...operations].flatMap((id) =>
        indexedRows(events, "operation", operationOf, id),
      );
      const keys = new Map<string, RecordHistoryEvent>(
        known.map((event) => [`${event.operationId}:${event.ordinal}`, event]),
      );
      for (const event of batch) {
        const key = `${event.operationId}:${event.ordinal}`;
        const existing = staged.get(event.id) ?? events.get(event.id) ?? keys.get(key);
        if (existing) {
          if (!sameValue(existing, event)) throw new Error("Conflicting history event.");
          continue;
        }
        const snapshot = structuredClone(event);
        staged.set(event.id, snapshot);
        keys.set(key, snapshot);
      }
      // All validation/cloning precedes publication, including idempotent retries.
      for (const [id, event] of staged) events.set(id, event);
    },
    readPage(stream, highWater) {
      // Newest first. A commit publishes another map of events: its index goes on from there.
      return indexedRows(events, "stream", streamOf, `${stream.module}:${stream.recordId}`)
        .filter((event) => event.sequence <= highWater)
        .sort(
          (a, b) => b.sequence - a.sequence || b.ordinal - a.ordinal || b.id.localeCompare(a.id),
        );
    },
  };
}
