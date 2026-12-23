import type { RecordHistoryEvent } from "../history";

import type { RecordHistoryStore } from "../history-store";
import { sameValue } from "../same-value";
import { indexedRows, VersionedMap } from "./versioned-map";

type Streams = { size: number; events: Map<string, RecordHistoryEvent[]> };
/**
 * Events by stream, newest first. A commit publishes a new map of events, so the index of a
 * published map stays right; the size covers the events appended to a map before that.
 */
const indexes = new WeakMap<ReadonlyMap<string, RecordHistoryEvent>, Streams>();
const streamKey = (module: string, recordId: string) => `${module}:${recordId}`;

function streamsOf(events: ReadonlyMap<string, RecordHistoryEvent>): Streams["events"] {
  const known = indexes.get(events);
  if (known?.size === events.size) return known.events;
  const streams: Streams["events"] = new Map();
  for (const event of events.values()) {
    const key = streamKey(event.stream.module, event.stream.recordId);
    const stream = streams.get(key);
    if (stream) stream.push(event);
    else streams.set(key, [event]);
  }
  for (const stream of streams.values())
    stream.sort(
      (a, b) => b.sequence - a.sequence || b.ordinal - a.ordinal || b.id.localeCompare(a.id),
    );
  indexes.set(events, { size: events.size, events: streams });
  return streams;
}

const noteIdOf = (event: RecordHistoryEvent) =>
  event.kind === "note_added" ? [event.subject.recordId] : [];
/** The entries that tell of an added note, of one note or of all or some. */
export function noteHistory(events: ReadonlyMap<string, RecordHistoryEvent>) {
  let entries: RecordHistoryEvent[] | undefined;
  const all = () => {
    entries ??= [...events.values()].filter((event) => event.kind === "note_added");
    return entries;
  };
  const of = (id: string) =>
    events instanceof VersionedMap
      ? indexedRows(events, "note", noteIdOf, id)
      : all().filter((event) => event.subject.recordId === id);
  return { of, all: (ids?: readonly string[]) => ids?.flatMap(of) ?? all() };
}

export function fixtureHistoryStore(events: Map<string, RecordHistoryEvent>): RecordHistoryStore {
  return {
    appendBatch(batch) {
      const staged = new Map<string, RecordHistoryEvent>();
      const operations = new Set(batch.map((event) => event.operationId));
      const known =
        events instanceof VersionedMap
          ? [...operations].flatMap((id) =>
              indexedRows(events, "operation", (event) => [event.operationId], id),
            )
          : [...events.values()].filter((event) => operations.has(event.operationId));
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
      return (streamsOf(events).get(streamKey(stream.module, stream.recordId)) ?? []).filter(
        (event) => event.sequence <= highWater,
      );
    },
  };
}
