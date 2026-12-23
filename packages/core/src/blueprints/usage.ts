import type { FieldDefinition, JsonObject } from "../records/contract";
import type { RecordHistoryEvent } from "../records/history";
import { type BlueprintMembership, processStates, type StoredBlueprint, stateOf } from "./model";

export interface Duration {
  /** How often it was measured. */
  count: number;
  /** Seconds. */
  average: number;
  shortest: number;
  longest: number;
}

export interface BlueprintUsage {
  id: string;
  name: string;
  module: string;
  /** The field whose value is the state. */
  field: string;
  enabled: boolean;
  /** Records that entered, counted again each time they do. */
  entered: number;
  active: number;
  completed: number;
  /** Left before the end: let out, or moved to a value outside the process. */
  left: number;
  /** From entering to completing; null until a record has completed. */
  time: Duration | null;
  states: { value: string; label: string; active: number; time: Duration | null }[];
  transitions: { id: string; name: string; count: number }[];
}

function measured(seconds: readonly number[]): Duration | null {
  if (!seconds.length) return null;
  let [sum, shortest, longest] = [0, Number.POSITIVE_INFINITY, 0];
  for (const value of seconds) {
    sum += value;
    shortest = Math.min(shortest, value);
    longest = Math.max(longest, value);
  }
  return { count: seconds.length, average: Math.round(sum / seconds.length), shortest, longest };
}

const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

/** What the timelines say about one blueprint. Records deleted for good are no longer counted. */
export function usageOf(
  blueprint: StoredBlueprint,
  field: FieldDefinition | undefined,
  /** Events of this blueprint in the order they happened. */
  events: Iterable<RecordHistoryEvent>,
  /** Records inside, with the value of their field. */
  inside: readonly { membership: BlueprintMembership; value: unknown }[],
): BlueprintUsage {
  const labels = new Map(
    (field ? processStates(field) : []).map(({ value, label }) => [value, label]),
  );
  const order = [blueprint.published, blueprint.draft].flatMap(
    (definition) => definition?.states.map(({ value }) => value) ?? [],
  );
  const names = new Map(
    (blueprint.published?.transitions ?? []).map(({ id, name }) => [id, { name, count: 0 }]),
  );
  const stays = new Map<string, number[]>();
  const whole: number[] = [];
  const entries = new Map<string, number>();
  const last = new Map<string, string>();
  const counts = { entered: 0, completed: 0, left: 0 };
  for (const event of events) {
    const payload = (event.payload ?? {}) as JsonObject;
    const record = event.stream.recordId;
    const at = Date.parse(event.occurredAt);
    const { action } = payload;
    const from = String(payload.from ?? "");
    if (!labels.has(from)) labels.set(from, String(payload.fromLabel ?? from));
    if (action === "entered") {
      counts.entered++;
      entries.set(record, at);
    } else if (action === "transition" || action === "moved") {
      push(stays, from, Number(payload.seconds) || 0);
      last.set(record, event.operationId);
      if (action === "transition") {
        const id = String(payload.transitionId);
        const known = names.get(id) ?? { name: String(payload.transition), count: 0 };
        names.set(id, { ...known, count: known.count + 1 });
      }
    } else {
      // The step that ended the process has measured the state already.
      if (last.get(record) !== event.operationId) push(stays, from, Number(payload.seconds) || 0);
      const started = entries.get(record);
      if (action === "completed") {
        counts.completed++;
        if (started !== undefined) whole.push(Math.max(0, Math.round((at - started) / 1000)));
      } else counts.left++;
      entries.delete(record);
    }
  }
  const active = new Map<string, number>();
  for (const { value } of inside) {
    const state = stateOf(value as never);
    active.set(state, (active.get(state) ?? 0) + 1);
  }
  const states = [...new Set([...order, ...active.keys(), ...stays.keys()])];
  return {
    id: blueprint.id,
    name: blueprint.name,
    module: blueprint.module,
    field: blueprint.field,
    enabled: blueprint.enabled,
    ...counts,
    active: inside.length,
    time: measured(whole),
    states: states.map((value) => ({
      value,
      label: labels.get(value) ?? value,
      active: active.get(value) ?? 0,
      time: measured(stays.get(value) ?? []),
    })),
    transitions: [...names].map(([id, item]) => ({ id, ...item })),
  };
}
