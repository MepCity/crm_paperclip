import { criteriaTree } from "../../automation/model";
import type { RuleCriteria } from "../../automation/pattern";
import { zonedDay } from "../../format";
import type { Criteria, FieldDefinition, FieldValue, RecordData } from "../contract";
import { homeAmount } from "../currencies";
import { AmountSum } from "../decimal";
import { isStored } from "../scoring";
import {
  boundScore,
  labelOf,
  type RecordSegment,
  rankedScores,
  type Scores,
  type Segmentation,
  type StoredSegment,
} from "../segmentation";
import { calendarDays } from "./deals/history";
import type { FixtureModuleStore } from "./hooks";
import { matches } from "./query";
import { rowsByParent } from "./rollups";

/** Server-only field: what the last count found for the record. */
export const SEGMENT_KEY = "$segment";

type Modules = ReadonlyMap<string, FixtureModuleStore>;
type Fields = ReadonlyMap<string, FieldDefinition>;
export type Segmentations = ReadonlyMap<string, Segmentation>;
type Counted = Omit<StoredSegment, "previous">;
/** What a count needs to know: which records name which, by what they are scored and how. */
export type ScoredBy = Pick<
  Segmentation,
  | ("id" | "epoch" | "timeZone")
  | ("module" | "source" | "link" | "criteria" | "sourceCriteria")
  | ("recencyField" | "frequencyField" | "monetaryField")
  | ("maxScore" | "method" | "bounds")
>;

export const storedSegment = (record: RecordData | undefined): StoredSegment | undefined =>
  record?.fields[SEGMENT_KEY] as unknown as StoredSegment | undefined;

const namesIn = (tree: Criteria): readonly string[] =>
  "group" in tree ? tree.group.flatMap(namesIn) : [tree.field];

/** A test of the conditions; those on a field that is gone or calculated by now meet nothing. */
export function tester(criteria: RuleCriteria | null, fields: Fields, now: Date, timeZone: string) {
  const tree = criteriaTree(criteria);
  if (!tree) return () => true;
  const usable = namesIn(tree).every((name) => isStored(fields.get(name)));
  const runtime = { userId: "", now, timeZone, stored: true } as const;
  return (record: RecordData) => usable && matches(record, tree, runtime, fields);
}

/** Values are read in parts, so the requests of other people go in between. */
const PART = 1_000;
const pause = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * What each record of the module gets, from one moment of the store: every later write replaces
 * the maps it changes and leaves these alone. Records without all three values are not in it.
 */
export async function countSegments(
  segmentation: ScoredBy,
  modules: Modules,
  fieldsOf: (module: string) => Fields,
  now: Date,
  /** Limits beyond the stored conditions. */
  only: {
    targets?: ReadonlySet<string>;
    rows?: (row: RecordData) => boolean;
  } = {},
): Promise<ReadonlyMap<string, Counted>> {
  const { module, source, link, timeZone, maxScore } = segmentation;
  const { recencyField, frequencyField, monetaryField } = segmentation;
  const targets = modules.get(module)?.records;
  const rows = modules.get(source)?.records;
  const fields = fieldsOf(module);
  const sourceFields = fieldsOf(source);
  const found: Omit<Counted, "id" | "epoch" | "scores">[] = [];
  const ids: string[] = [];
  const days: number[] = [];
  const frequencies: number[] = [];
  const usable =
    [link, recencyField, monetaryField].every((name) => isStored(sourceFields.get(name))) &&
    (!frequencyField || isStored(fields.get(frequencyField)));
  if (!targets || !rows || !usable) return new Map();
  const today = zonedDay(now, timeZone);
  const included = tester(segmentation.criteria, fields, now, timeZone);
  const counts = tester(segmentation.sourceCriteria, sourceFields, now, timeZone);
  const byTarget = rowsByParent(rows, link, module);
  await pause();
  let work = 0;
  for (const target of targets.values()) {
    if (++work % PART === 0) await pause();
    if ((only.targets && !only.targets.has(target.id)) || !included(target)) continue;
    let lastDay = "";
    let count = 0;
    const sum = new AmountSum();
    for (const row of byTarget.get(target.id) ?? []) {
      work++;
      if ((only.rows && !only.rows(row)) || !counts(row)) continue;
      count++;
      const date = row.fields[recencyField];
      if (typeof date === "string" && date) {
        const day = date.length > 10 ? zonedDay(new Date(date), timeZone) : date;
        if (day > lastDay) lastDay = day;
      }
      const amount = row.fields[monetaryField];
      if (typeof amount === "number") sum.add(homeAmount(row.fields, amount));
    }
    const frequency = frequencyField ? target.fields[frequencyField] : count;
    if (!lastDay || typeof frequency !== "number") continue;
    found.push({ lastDay, count, total: sum.total().round(2) });
    ids.push(target.id);
    // A day that is still to come is as good as today.
    days.push(Math.max(0, calendarDays(lastDay, today)));
    frequencies.push(frequency);
  }
  await pause();
  let score: (index: number) => Scores;
  if (segmentation.method === "automatic") {
    const recency = rankedScores(
      days.map((value) => -value),
      maxScore,
    );
    await pause();
    const frequency = rankedScores(frequencies, maxScore);
    await pause();
    const monetary = rankedScores(
      found.map(({ total }) => total),
      maxScore,
    );
    await pause();
    // `-0` and `0` are one key of a map, so a purchase of today is found too.
    score = (index) => [
      recency.get(-(days[index] as number)) as number,
      frequency.get(frequencies[index] as number) as number,
      monetary.get(found[index]?.total as number) as number,
    ];
  } else {
    const { bounds } = segmentation;
    score = (index) => [
      boundScore(days[index] as number, bounds.recency, true),
      boundScore(frequencies[index] as number, bounds.frequency, false),
      boundScore(found[index]?.total as number, bounds.monetary, false),
    ];
  }
  const { id, epoch } = segmentation;
  return new Map(
    found.map((values, index) => [
      ids[index] as string,
      { id, epoch, scores: score(index), ...values },
    ]),
  );
}

const sameScores = (a: Scores, b: Scores) => a.every((value, index) => value === b[index]);

/** The record with the outcome of a count; the same object when nothing is new. */
export function withSegment(record: RecordData, counted: Counted | undefined): RecordData {
  const before = storedSegment(record);
  if (!counted) {
    if (!before) return record;
    const { [SEGMENT_KEY]: _gone, ...fields } = record.fields;
    return { ...record, fields };
  }
  const known = before?.id === counted.id && before.epoch === counted.epoch ? before : undefined;
  const same = known && sameScores(known.scores, counted.scores);
  if (
    same &&
    known.lastDay === counted.lastDay &&
    known.count === counted.count &&
    known.total === counted.total
  )
    return record;
  const next: StoredSegment = {
    ...counted,
    previous: same ? known.previous : (known?.scores ?? null),
  };
  return { ...record, fields: { ...record.fields, [SEGMENT_KEY]: next as unknown as FieldValue } };
}

const published = (module: string, segmentations: Segmentations): Segmentation | undefined => {
  for (const item of segmentations.values())
    if (item.status === "published") return item.module === module ? item : undefined;
  return undefined;
};

/** The segment of the record in the published segmentation, if it has one. */
export function segmentOf(module: string, record: RecordData, segmentations: Segmentations) {
  const segmentation = published(module, segmentations);
  const stored = storedSegment(record);
  return segmentation && stored?.id === segmentation.id && stored.epoch === segmentation.epoch
    ? { segmentation, stored }
    : undefined;
}

/** The segment fields as readers see them. */
export function projectedSegment(
  module: string,
  record: RecordData,
  segmentations: Segmentations,
): Record<string, FieldValue> {
  const { segmentation, stored } = segmentOf(module, record, segmentations) ?? {};
  const label = segmentation && stored && labelOf(segmentation.labels, stored.scores);
  return {
    Segment__s: label?.name ?? null,
    Recency_Score__s: stored?.scores[0] ?? null,
    Frequency_Score__s: stored?.scores[1] ?? null,
    Monetary_Score__s: stored?.scores[2] ?? null,
  };
}

export const segmentSummary = (
  { segmentation, stored }: NonNullable<ReturnType<typeof segmentOf>>,
  withDetails: boolean,
): RecordSegment => ({
  segmentation: segmentation.name,
  label: labelOf(segmentation.labels, stored.scores)?.name ?? null,
  scores: stored.scores,
  previous: stored.previous,
  source: segmentation.source,
  countedAt: segmentation.run?.finishedAt ?? null,
  ...(withDetails
    ? { details: { lastDay: stored.lastDay, count: stored.count, total: stored.total } }
    : {}),
});
