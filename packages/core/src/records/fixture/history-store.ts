import type { RecordHistoryEvent } from "../history";

import type { RecordHistoryStore } from "../history-store";
import { sameValue } from "../same-value";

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

export function fixtureHistoryStore(events: Map<string, RecordHistoryEvent>): RecordHistoryStore {
  return {
    appendBatch(batch) {
      const staged = new Map(events);
      const keys = new Map(
        [...events.values()].map((event) => [`${event.operationId}:${event.ordinal}`, event]),
      );
      for (const event of batch) {
        const key = `${event.operationId}:${event.ordinal}`;
        const existing = staged.get(event.id) ?? keys.get(key);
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
