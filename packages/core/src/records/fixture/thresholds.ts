import { criteriaTree } from "../../automation/model";
import type { Criteria, FieldDefinition, FieldValue, RecordData } from "../contract";
import { isJsonObject } from "../json";
import { isStored } from "../scoring";
import {
  type AssignmentPermit,
  type AssignmentThreshold,
  periodStart,
  type RuleAssignment,
  type ThresholdCalendar,
} from "../thresholds";
import type { FixtureModuleStore } from "./hooks";
import { matches } from "./query";
import { changedKeys } from "./versioned-map";

/** Server-only field: a record that waits with the default assignee because of a threshold. */
export const OVERFLOW_KEY = "$overflow";
export interface Overflow {
  thresholdId: string;
  /** Who should have got the record. */
  userId: string;
  ruleId: string;
  /** Who holds it meanwhile; it no longer waits once somebody else owns it. */
  holderId: string;
  /** Since when it waits. */
  at: string;
}

/**
 * How many records of a module a person was given, by quarter of an hour. Every time zone begins
 * its days on a quarter, so the same counts serve any zone, week start and period.
 */
export type AssignmentTally = Readonly<Record<string, number>>;
export type Tallies = ReadonlyMap<string, AssignmentTally>;
type Thresholds = ReadonlyMap<string, AssignmentThreshold>;
type Fields = ReadonlyMap<string, FieldDefinition>;
type Modules = ReadonlyMap<string, FixtureModuleStore>;

const DAY = 86_400_000;
const QUARTER = 900_000;
/** The longest period is a month. */
const KEPT = 32 * DAY;
const quarterOf = (instant: number) => Math.floor(instant / QUARTER);
export const tallyKey = (module: string, userId: string) => `${module}:${userId}`;

export function counted(tally: AssignmentTally | undefined, at: number, now: number) {
  const oldest = quarterOf(now - KEPT);
  const kept = Object.entries(tally ?? {}).filter(([quarter]) => Number(quarter) >= oldest);
  const quarter = String(quarterOf(at));
  return Object.fromEntries([
    ...kept,
    [quarter, (kept.find(([known]) => known === quarter)?.[1] ?? 0) + 1],
  ]);
}

/** Starts the count of people who had none with the records they own and the time these are from. */
export function seededTallies(
  tallies: Tallies,
  module: string,
  userIds: readonly string[],
  records: Iterable<RecordData>,
  now: number,
): Tallies {
  const fresh = new Map<string, AssignmentTally>(
    userIds.filter((id) => !tallies.has(tallyKey(module, id))).map((id) => [id, {}]),
  );
  if (!fresh.size) return tallies;
  for (const { fields } of records) {
    const tally = fresh.get(String(fields.Owner));
    const at = Date.parse(String(fields.Created_Time));
    if (tally && at >= now - KEPT && at <= now)
      fresh.set(String(fields.Owner), counted(tally, at, now));
  }
  return new Map([
    ...tallies,
    ...[...fresh].map(([userId, tally]) => [tallyKey(module, userId), tally] as const),
  ]);
}

export const thresholdOf = (thresholds: Thresholds, module: string, userId: unknown) => {
  for (const threshold of thresholds.values())
    if (threshold.module === module && threshold.users.some((user) => user.userId === userId))
      return threshold;
  return undefined;
};

const names = (tree: Criteria): readonly string[] =>
  "group" in tree ? tree.group.flatMap(names) : [tree.field];

function fits(
  tree: Criteria | null,
  record: RecordData,
  fields: Fields,
  now: Date,
  { timeZone, fiscalYear }: ThresholdCalendar,
): boolean {
  // A condition on a field that was deleted or became a calculated one since cannot be met.
  return (
    tree !== null &&
    names(tree).every((name) => isStored(fields.get(name))) &&
    matches(record, tree, { userId: "", now, timeZone, fiscalYear, stored: true }, fields)
  );
}

export const isExempt = (
  threshold: AssignmentThreshold,
  record: RecordData,
  fields: Fields,
  now: Date,
  calendar: ThresholdCalendar,
) => fits(criteriaTree(threshold.exemption), record, fields, now, calendar);

/** Whether the person may get one more record, exemptions aside. */
export function permitOf(
  threshold: AssignmentThreshold,
  userId: string,
  input: {
    tallies: Tallies;
    records: ReadonlyMap<string, RecordData>;
    fields: Fields;
    now: Date;
    calendar: ThresholdCalendar;
    /** The record being given out, which is no backlog of its own. */
    recordId?: string;
  },
): AssignmentPermit {
  const { calendar } = input;
  const now = input.now.getTime();
  const max = threshold.users.find((user) => user.userId === userId)?.max ?? 0;
  const since = quarterOf(periodStart(now, threshold.period, calendar));
  let assigned = 0;
  for (const [quarter, count] of Object.entries(
    input.tallies.get(tallyKey(threshold.module, userId)) ?? {},
  ))
    if (Number(quarter) >= since) assigned += count;
  let backlog = 0;
  if (threshold.backlog) {
    const tree = criteriaTree(threshold.backlog.criteria);
    const oldest = now - threshold.backlog.ageDays * DAY;
    for (const record of input.records.values())
      if (
        record.fields.Owner === userId &&
        record.id !== input.recordId &&
        record.fields.Converted__s !== true &&
        Date.parse(String(record.fields.Created_Time)) <= oldest &&
        (!tree || fits(tree, record, input.fields, input.now, calendar))
      )
        backlog++;
  }
  const maxBacklog = threshold.backlog?.max ?? null;
  const reason =
    maxBacklog !== null && backlog >= maxBacklog
      ? "backlog"
      : assigned >= max
        ? "limit_reached"
        : "allowed";
  return {
    allow: reason === "allowed",
    reason,
    remaining: reason === "allowed" ? max - assigned : 0,
    assigned,
    max,
    backlog,
    maxBacklog,
  };
}

export const overflowOf = (record: RecordData | undefined): Overflow | null => {
  const value = record?.fields[OVERFLOW_KEY];
  return isJsonObject(value) ? (value as unknown as Overflow) : null;
};

/** `refused` says that the person of a strict assignment is over the limit. */
export function placeWithinThreshold(input: {
  assignment: RuleAssignment;
  thresholds: Thresholds;
  tallies: Tallies;
  module: string;
  record: RecordData;
  records: ReadonlyMap<string, RecordData>;
  fields: Fields;
  now: Date;
  members: readonly string[];
  writerId: string;
}): { Owner: string; overflow: Overflow | null } | "refused" | null {
  const { assignment, module, record, now, members } = input;
  const userId = record.fields.Owner;
  if (typeof userId !== "string") return null;
  const threshold = thresholdOf(input.thresholds, module, userId);
  if (!threshold?.active) return null;
  const { channel, calendar } = assignment;
  if (channel === "workflow" && !threshold.applyTo.workflow) return null;
  if (channel === "api" && !threshold.applyTo.api) return null;
  if (isExempt(threshold, record, input.fields, now, calendar)) return null;
  if (permitOf(threshold, userId, { ...input, calendar, recordId: record.id }).allow) return null;
  if (assignment.strict) return "refused";
  const holderId = [threshold.defaultAssigneeId, assignment.fallbackOwnerId, input.writerId].find(
    (id) => id !== undefined && members.includes(id),
  );
  if (!holderId || holderId === userId) return null;
  return {
    Owner: holderId,
    overflow: {
      thresholdId: threshold.id,
      userId,
      ruleId: assignment.ruleId,
      holderId,
      at: now.toISOString(),
    },
  };
}

/**
 * Counts the records a commit gave to people with a threshold, however they were given, and
 * forgets that a record waits once somebody else owns it. Merges and restores give nobody work.
 */
export function settleAssignments(input: {
  before: Modules;
  after: Modules;
  thresholds: Thresholds;
  tallies: Tallies;
  mechanism: string;
  now: Date;
  calendar: ThresholdCalendar;
  fieldsOf(module: string): readonly FieldDefinition[];
  writable(module: string): Map<string, RecordData>;
}): Tallies {
  const { before, after, thresholds, now } = input;
  if (!thresholds.size) return input.tallies;
  const counts = !["merge", "restore", "rollback"].includes(input.mechanism);
  let tallies = input.tallies;
  for (const module of new Set([...thresholds.values()].map((threshold) => threshold.module))) {
    const old = before.get(module)?.records;
    const next = after.get(module)?.records;
    if (!next || old === next) continue;
    let fields: Fields | undefined;
    const settled: RecordData[] = [];
    for (const id of changedKeys(old, next) ?? next.keys()) {
      const record = next.get(id);
      const previous = old?.get(id);
      if (!record || previous === record) continue;
      const overflow = overflowOf(record);
      if (overflow && overflow.holderId !== record.fields.Owner) {
        const { [OVERFLOW_KEY]: _done, ...rest } = record.fields;
        settled.push({ ...record, fields: rest });
      }
      const owner = record.fields.Owner;
      if (!counts || typeof owner !== "string" || previous?.fields.Owner === owner) continue;
      const threshold = thresholdOf(thresholds, module, owner);
      if (!threshold) continue;
      fields ??= new Map(input.fieldsOf(module).map((field) => [field.apiName, field]));
      if (isExempt(threshold, record, fields, now, input.calendar)) continue;
      const key = tallyKey(module, owner);
      tallies = new Map(tallies).set(key, counted(tallies.get(key), now.getTime(), now.getTime()));
    }
    if (settled.length) {
      const records = input.writable(module);
      for (const record of settled) records.set(record.id, record);
    }
  }
  return tallies;
}

/** The marker as a stored field value. */
export const overflowValue = (overflow: Overflow) => ({ ...overflow }) as unknown as FieldValue;
