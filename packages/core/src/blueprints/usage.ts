import type { FieldDefinition, JsonObject } from "../records/contract";
import type { RecordHistoryEvent } from "../records/history";
import { ALWAYS, isWithin, type Span } from "../usage-period";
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
  /** The blueprint itself was deleted; its name is the last one a record saw. */
  deleted: boolean;
  /** Records that entered, counted again each time they do. */
  entered: number;
  active: number;
  completed: number;
  /** Left before the end: let out, or moved to a value outside the process. */
  left: number;
  /** Went away while they were inside, most of them because the record was deleted. */
  gone: number;
  /** From entering to completing; null until a record has completed. */
  time: Duration | null;
  states: { value: string; label: string; active: number; time: Duration | null }[];
  transitions: { id: string; name: string; count: number; records: number }[];
}

/** One stay of a record in a state; `end` is null while it lasts. */
interface Stay {
  record: string;
  state: string;
  start: number;
  end: number | null;
  seconds: number;
}

export interface UsageInput {
  blueprint: Pick<StoredBlueprint, "id" | "name" | "module" | "field" | "enabled"> &
    Partial<Pick<StoredBlueprint, "published" | "draft">> & { deleted?: boolean };
  field: FieldDefinition | undefined;
  /** Events of this blueprint in the order they happened. */
  events: Iterable<RecordHistoryEvent>;
  /** Records inside, with the value of their field. */
  inside: readonly { membership: BlueprintMembership; value: unknown }[];
  now: Date;
}

/** What the timelines say: every stay, every run from entry to end and every step. */
function readTimelines({ blueprint, field, events, inside, now }: UsageInput) {
  const labels = new Map(
    (field ? processStates(field) : []).map(({ value, label }) => [value, label]),
  );
  const stays: Stay[] = [];
  const runs: { record: string; at: number; seconds: number | null; completed: boolean }[] = [];
  const entered: { record: string; at: number }[] = [];
  const steps: { record: string; at: number; id: string; name: string }[] = [];
  const open = new Map<string, number>();
  const last = new Map<string, string>();
  for (const event of events) {
    const payload = (event.payload ?? {}) as JsonObject;
    const record = event.stream.recordId;
    const at = Date.parse(event.occurredAt);
    const { action } = payload;
    if (action === "entered") {
      const to = String(payload.to ?? "");
      if (!labels.has(to)) labels.set(to, String(payload.toLabel ?? to));
      entered.push({ record, at });
      open.set(record, at);
      continue;
    }
    const from = String(payload.from ?? "");
    if (!labels.has(from)) labels.set(from, String(payload.fromLabel ?? from));
    const seconds = Number(payload.seconds) || 0;
    const stay = { record, state: from, start: at - seconds * 1000, end: at, seconds };
    if (action === "transition" || action === "moved") {
      stays.push(stay);
      last.set(record, event.operationId);
      if (action === "transition")
        steps.push({
          ...{ record, at },
          ...{ id: String(payload.transitionId), name: String(payload.transition) },
        });
      continue;
    }
    // The step that ended the process has measured the state already.
    if (last.get(record) !== event.operationId) stays.push(stay);
    const started = open.get(record);
    runs.push({
      ...{ record, at, completed: action === "completed" },
      seconds: started === undefined ? null : Math.max(0, Math.round((at - started) / 1000)),
    });
    open.delete(record);
  }
  for (const { membership, value } of inside) {
    open.delete(membership.recordId);
    const start = Date.parse(membership.since);
    stays.push({
      ...{ record: membership.recordId, state: stateOf(value as never), start, end: null },
      seconds: Math.max(0, Math.round((now.getTime() - start) / 1000)),
    });
  }
  const label = (state: string) => labels.get(state) ?? state;
  return { blueprint, stays, runs, entered, steps, gone: open.size, label };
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

/**
 * The figures of one blueprint. What happened is counted by the time it happened, a stay and a
 * whole run by the time they ended; `active` and `gone` are how things are now.
 */
export function usageOf(input: UsageInput, span: Span = ALWAYS): BlueprintUsage {
  const { blueprint, stays, runs, entered, steps, gone, label } = readTimelines(input);
  const within = <Item extends { at: number }>(items: readonly Item[]) =>
    items.filter(({ at }) => isWithin(at, span));
  const ended = within(runs);
  const transitions = new Map(
    (blueprint.published?.transitions ?? []).map(({ id, name }) => [
      id,
      { name, count: 0, records: new Set<string>() },
    ]),
  );
  for (const { id, name, record } of within(steps)) {
    const known = transitions.get(id) ?? { name, count: 0, records: new Set<string>() };
    known.count++;
    known.records.add(record);
    transitions.set(id, known);
  }
  const finished = stays.filter(({ end }) => end !== null && isWithin(end, span));
  const states = new Set([
    ...[blueprint.published, blueprint.draft].flatMap(
      (definition) => definition?.states.map(({ value }) => value) ?? [],
    ),
    ...stays.filter(({ end }) => end === null).map(({ state }) => state),
    ...finished.map(({ state }) => state),
  ]);
  return {
    id: blueprint.id,
    name: blueprint.name,
    module: blueprint.module,
    field: blueprint.field,
    enabled: blueprint.enabled,
    deleted: blueprint.deleted === true,
    entered: within(entered).length,
    active: input.inside.length,
    completed: ended.filter(({ completed }) => completed).length,
    left: ended.filter(({ completed }) => !completed).length,
    gone,
    time: measured(
      ended.flatMap(({ completed, seconds }) => (completed && seconds !== null ? [seconds] : [])),
    ),
    states: [...states].map((value) => ({
      value,
      label: label(value),
      active: stays.filter(({ state, end }) => end === null && state === value).length,
      time: measured(finished.flatMap((stay) => (stay.state === value ? [stay.seconds] : []))),
    })),
    transitions: [...transitions].map(([id, { name, count, records }]) => ({
      ...{ id, name, count },
      records: records.size,
    })),
  };
}

export interface ActiveRecord {
  recordId: string;
  state: string;
  stateLabel: string;
  enteredAt: string;
  since: string;
  /** Transitions taken since it entered. */
  steps: number;
}
export interface CompletedRecord {
  recordId: string;
  /** The last time. */
  completedAt: string;
  times: number;
  seconds: number | null;
}
export interface StateTime {
  recordId: string;
  state: string;
  stateLabel: string;
  /** How often it was in the state, and for how long together. */
  times: number;
  seconds: number;
  /** It is in the state now, so the time still grows. */
  now: boolean;
}
export interface RecordUsage {
  active: ActiveRecord[];
  completed: CompletedRecord[];
  states: StateTime[];
}

/** The same timelines per record. Of a stay only the part inside `span` is counted. */
export function recordUsageOf(input: UsageInput, span: Span = ALWAYS): RecordUsage {
  const { stays, runs, steps, label } = readTimelines(input);
  const active = input.inside.map(({ membership, value }) => ({
    recordId: membership.recordId,
    state: stateOf(value as never),
    stateLabel: label(stateOf(value as never)),
    enteredAt: membership.enteredAt,
    since: membership.since,
    steps: steps.filter(
      ({ record, at }) => record === membership.recordId && at >= Date.parse(membership.enteredAt),
    ).length,
  }));
  const completed = new Map<string, CompletedRecord>();
  for (const { record, at, seconds, completed: whole } of runs)
    if (whole && isWithin(at, span))
      completed.set(record, {
        ...{ recordId: record, completedAt: new Date(at).toISOString(), seconds },
        times: (completed.get(record)?.times ?? 0) + 1,
      });
  const totals = new Map<string, StateTime>();
  const now = input.now.getTime();
  for (const { record, state, start, end, seconds } of stays) {
    const from = Math.max(start, span.from);
    const before = Math.min(end ?? now, span.before);
    // A stay of no length counts where it happened.
    if (before < from || !isWithin(from, span)) continue;
    const key = JSON.stringify([record, state]);
    const total = totals.get(key) ?? {
      ...{ recordId: record, state, stateLabel: label(state), times: 0, seconds: 0, now: false },
    };
    total.times++;
    total.seconds +=
      from === start && before === (end ?? now) ? seconds : Math.round((before - from) / 1000);
    total.now ||= end === null;
    totals.set(key, total);
  }
  return {
    active: active.sort((a, b) => a.since.localeCompare(b.since)),
    completed: [...completed.values()].sort((a, b) => b.completedAt.localeCompare(a.completedAt)),
    states: [...totals.values()].sort((a, b) => b.seconds - a.seconds),
  };
}
