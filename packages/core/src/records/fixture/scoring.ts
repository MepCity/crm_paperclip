import { criteriaTree } from "../../automation/model";
import { activityLinkIds } from "../activities";
import { APPOINTMENTS } from "../booking";
import type { Criteria, FieldDefinition, FieldValue, RecordData } from "../contract";
import type { RecordHistoryEvent } from "../history";
import { isJsonObject } from "../json";
import { sameValue } from "../same-value";
import {
  addScores,
  isStored,
  PEOPLE_MODULES,
  type RecordRuleScore,
  type ScoreParts,
  type ScoringRule,
  type ScoringSignal,
  scoreFields,
} from "../scoring";
import type { FixtureModuleStore } from "./hooks";
import { matches } from "./query";
import { changedKeys, indexedRows, VersionedMap } from "./versioned-map";

/** Server-only field: the points of each rule for this record, by rule id. */
export const SCORES_KEY = "$scores";
/** Server-only field: how often each signal of an administrator's own was raised for this person. */
export const SIGNALS_KEY = "$signals";

type Modules = ReadonlyMap<string, FixtureModuleStore>;
type Rules = ReadonlyMap<string, ScoringRule>;
type Fields = ReadonlyMap<string, FieldDefinition>;
type SignalCounts = Partial<Record<ScoringSignal, number>>;
type StoredScores = Readonly<Record<string, readonly [number, number, number, number]>>;

const storedScores = (record: RecordData | undefined): StoredScores =>
  (record?.fields[SCORES_KEY] ?? {}) as unknown as StoredScores;

/** The modules whose records are signals. */
export const SIGNAL_MODULES = [
  "Calls",
  "Events",
  "Tasks",
  "Campaign_Members",
  APPOINTMENTS,
  "Cases",
] as const;

interface RaisedSignals {
  counts: Readonly<Record<string, number>>;
  /** The last ones that were counted: a delivery that is repeated counts nothing twice. */
  last: readonly string[];
}
const REMEMBERED = 200;
const raisedSignals = (record: RecordData): RaisedSignals =>
  (record.fields[SIGNALS_KEY] as unknown as RaisedSignals | undefined) ?? { counts: {}, last: [] };

/** The record with `signals` counted, or the same record when it knows them all. */
export function withRaisedSignals(
  record: RecordData,
  signals: readonly { id: string; source: string }[],
): RecordData {
  const { counts, last } = raisedSignals(record);
  const fresh = signals.filter(({ id }) => !last.includes(id));
  if (!fresh.length) return record;
  const next: Record<string, number> = { ...counts };
  for (const { source } of fresh) next[source] = (next[source] ?? 0) + 1;
  const value: RaisedSignals = {
    counts: next,
    last: [...last, ...fresh.map(({ id }) => id)].slice(-REMEMBERED),
  };
  return { ...record, fields: { ...record.fields, [SIGNALS_KEY]: value as unknown as FieldValue } };
}

/** The leads or contacts a call, a meeting, a task or a campaign membership is about. */
export function peopleOf(module: string, record: RecordData, people: string): readonly string[] {
  if (module === "Campaign_Members") {
    const ref = record.fields[people === "Leads" ? "Lead" : "Contact"];
    return isJsonObject(ref) && typeof ref.id === "string" ? [ref.id] : [];
  }
  if (module === "Cases") {
    const ref = record.fields.Related_To;
    return people === "Contacts" && isJsonObject(ref) && typeof ref.id === "string" ? [ref.id] : [];
  }
  const linked = activityLinkIds(people, record);
  const participants = record.fields.Participants;
  if (module !== "Events" || !Array.isArray(participants)) return linked;
  const type = people === "Leads" ? "lead" : "contact";
  return [
    ...new Set([
      ...linked,
      ...participants.flatMap((item) => {
        const { type: kind, id } = (item ?? {}) as { type?: unknown; id?: unknown };
        return kind === type && typeof id === "string" ? [id] : [];
      }),
    ]),
  ];
}

export function signalsOf(module: string, { fields }: RecordData): readonly ScoringSignal[] {
  switch (module) {
    case "Calls":
      if (fields.Call_Type === "Inbound") return ["call_received"];
      if (fields.Call_Type === "Missed") return ["call_missed"];
      return fields.Outgoing_Call_Status === "Completed" ? ["call_made"] : [];
    case "Events":
      return ["meeting_added"];
    case "Tasks":
      return fields.Status === "Completed" ? ["task_completed"] : [];
    case "Campaign_Members":
      return fields.Member_Status === "Responded"
        ? ["campaign_added", "campaign_responded"]
        : ["campaign_added"];
    case APPOINTMENTS:
      return ["appointment_booked"];
    case "Cases":
      return ["case_created"];
    default:
      return [];
  }
}

/** How often each signal happened, per person; `only` limits the work to some people. */
export function signalCounts(
  people: string,
  modules: Modules,
  history: Iterable<RecordHistoryEvent> | undefined,
  only?: ReadonlySet<string>,
): ReadonlyMap<string, SignalCounts> {
  const counts = new Map<string, SignalCounts>();
  const count = (id: string, signal: ScoringSignal) => {
    if (only && !only.has(id)) return;
    const known = counts.get(id) ?? {};
    known[signal] = (known[signal] ?? 0) + 1;
    counts.set(id, known);
  };
  for (const module of SIGNAL_MODULES) {
    const records = modules.get(module)?.records;
    const about = (record: RecordData) => peopleOf(module, record, people);
    // Within an import the few people of one row are looked up instead of every signal.
    const rows =
      only && records instanceof VersionedMap
        ? new Set([...only].flatMap((id) => indexedRows(records, `people ${people}`, about, id)))
        : (records?.values() ?? []);
    for (const record of rows)
      for (const id of about(record))
        for (const signal of signalsOf(module, record)) count(id, signal);
  }
  const persons = modules.get(people)?.records;
  for (const id of only ?? persons?.keys() ?? []) {
    const record = persons?.get(id);
    if (!record || !Object.hasOwn(record.fields, SIGNALS_KEY)) continue;
    const known = counts.get(id) ?? {};
    counts.set(id, { ...known, ...raisedSignals(record).counts });
  }
  for (const event of history ?? [])
    if (event.stream.module === people && isSubmission(event))
      count(event.stream.recordId, "webform_submitted");
  return counts;
}

/** A submission either created the person or was merged into them; the history keeps both. */
const isSubmission = ({ source, kind, mechanism }: RecordHistoryEvent) =>
  (source === "webform" && kind === "record_created") || mechanism === "webform_merge";
/** The submissions of some people; in an import, whose history is long, through an index. */
export const submissionsOf = (
  events: ReadonlyMap<string, RecordHistoryEvent>,
  people: ReadonlySet<string>,
): Iterable<RecordHistoryEvent> =>
  events instanceof VersionedMap
    ? [...people].flatMap((id) =>
        indexedRows(
          events,
          "submission",
          (event) => (isSubmission(event) ? [event.stream.recordId] : []),
          id,
        ),
      )
    : events.values();

const trees = new WeakMap<ScoringRule, readonly { tree: Criteria; points: number }[]>();
const names = (tree: Criteria): readonly string[] =>
  "group" in tree ? tree.group.flatMap(names) : [tree.field];

function fieldRulesOf(rule: ScoringRule) {
  let known = trees.get(rule);
  if (!known) {
    known = rule.fieldRules.flatMap(({ criteria, points }) => {
      const tree = criteriaTree(criteria);
      return tree ? [{ tree, points }] : [];
    });
    trees.set(rule, known);
  }
  return known;
}

/** What one rule gives one record. Depends on stored values and signals only, never on the clock. */
export function ruleScore(
  rule: ScoringRule,
  record: RecordData,
  fields: Fields,
  signals: SignalCounts | undefined,
): ScoreParts {
  const runtime = {
    userId: "",
    now: new Date(0),
    timeZone: rule.timeZone,
    stored: true,
  } as const;
  let positive = 0;
  let negative = 0;
  for (const { tree, points } of fieldRulesOf(rule)) {
    // A condition on a field that was deleted or became a calculated one since cannot be met.
    if (
      !names(tree).every((name) => isStored(fields.get(name))) ||
      !matches(record, tree, runtime, fields)
    )
      continue;
    if (points > 0) positive += points;
    else negative += points;
  }
  let touchPositive = 0;
  let touchNegative = 0;
  for (const { signal, points } of rule.signalRules) {
    const total = (signals?.[signal] ?? 0) * points;
    if (points > 0) touchPositive += total;
    else touchNegative += total;
  }
  return {
    positive: positive + touchPositive,
    negative: negative + touchNegative,
    touchPositive,
    touchNegative,
  };
}

export const usesSignals = (rules: Iterable<ScoringRule>) =>
  [...rules].some((rule) => rule.signalRules.length > 0);

/** The record with the points of `rules` renewed and those of deleted rules removed. */
export function scored(
  record: RecordData,
  rules: readonly ScoringRule[],
  known: Rules,
  fields: Fields,
  signals: SignalCounts | undefined,
): RecordData {
  const before = storedScores(record);
  const next: Record<string, readonly [number, number, number, number]> = {};
  for (const [id, value] of Object.entries(before)) if (known.has(id)) next[id] = value;
  for (const rule of rules) {
    const score = ruleScore(rule, record, fields, signals);
    next[rule.id] = [score.positive, score.negative, score.touchPositive, score.touchNegative];
  }
  if (sameValue(before, next)) return record;
  return { ...record, fields: { ...record.fields, [SCORES_KEY]: next as unknown as FieldValue } };
}

const EMPTY: ReadonlyMap<string, SignalCounts> = new Map();

/**
 * Renews the scores that a commit may have changed: of every record it wrote, and of the people
 * whose calls, meetings, tasks or campaign memberships it wrote, moved or removed.
 */
export function settleScores(input: {
  before: Modules;
  after: Modules;
  /** At least the entries of these people. */
  history(people: ReadonlySet<string>): Iterable<RecordHistoryEvent>;
  rules: Rules;
  fieldsOf(module: string): readonly FieldDefinition[];
  /** Gives a map of the module's records that this commit may write to. */
  writable(module: string): Map<string, RecordData>;
}): void {
  const { before, after, history, rules } = input;
  const active = [...rules.values()].filter((rule) => rule.active);
  for (const module of new Set(active.map((rule) => rule.module))) {
    const mine = active.filter((rule) => rule.module === module);
    const signals = PEOPLE_MODULES.has(module) && usesSignals(mine);
    const touched = new Set<string>();
    const compare = (name: string, found: (record: RecordData) => void) => {
      const old = before.get(name)?.records;
      const next = after.get(name)?.records;
      if (old === next) return;
      const changed = changedKeys(old, next);
      for (const id of changed ?? next?.keys() ?? []) {
        const record = next?.get(id);
        const previous = old?.get(id);
        if (!record || previous === record || (previous && sameValue(previous, record))) continue;
        found(record);
        if (previous) found(previous);
      }
      for (const id of changed ?? old?.keys() ?? []) {
        const record = next?.has(id) ? undefined : old?.get(id);
        if (record) found(record);
      }
    };
    compare(module, (record) => touched.add(record.id));
    if (signals)
      for (const name of SIGNAL_MODULES)
        compare(name, (record) => {
          for (const id of peopleOf(name, record, module)) touched.add(id);
        });
    if (!touched.size) continue;
    // The history is long and tells of one signal only.
    const submissions = mine.some((rule) =>
      rule.signalRules.some(({ signal }) => signal === "webform_submitted"),
    );
    const counts = signals
      ? signalCounts(module, after, submissions ? history(touched) : undefined, touched)
      : EMPTY;
    const fields = new Map(input.fieldsOf(module).map((field) => [field.apiName, field]));
    const changed = [...touched].flatMap((id) => {
      const record = after.get(module)?.records.get(id);
      if (!record) return [];
      const next = scored(record, mine, rules, fields, counts.get(id));
      return next === record ? [] : [next];
    });
    if (!changed.length) continue;
    const records = input.writable(module);
    for (const record of changed) records.set(record.id, record);
  }
}

/** The points of each rule that still exists, for the page and the API of one record. */
export const recordScores = (
  module: string,
  record: RecordData,
  rules: Rules,
): readonly RecordRuleScore[] =>
  Object.entries(storedScores(record)).flatMap(([id, score]) => {
    const rule = rules.get(id);
    if (!rule || rule.module !== module) return [];
    const [positive, negative, touchPositive, touchNegative] = score;
    return [
      {
        ruleId: id,
        ruleName: rule.name,
        active: rule.active,
        positive,
        negative,
        touchPositive,
        touchNegative,
      },
    ];
  });

/** The score fields as readers see them. */
export function projectedScores(module: string, record: RecordData, rules: Rules) {
  const scores = recordScores(module, record, rules);
  return scoreFields(module, scores.length ? addScores(scores) : null);
}
