import { z } from "zod";
import { criteriaSchema } from "../automation/model";

/**
 * Segmentation by recency, frequency and monetary value (ADR 0036). Client-safe.
 *
 * A segmentation gives each record of one module three scores for the records of another module
 * that name it: how lately, how often and for how much. The labels then name combinations.
 */
export const SEGMENT_FIELDS = [
  "Segment__s",
  "Recency_Score__s",
  "Frequency_Score__s",
  "Monetary_Score__s",
] as const;
export const isSegmentField = (apiName: string) => SEGMENT_FIELDS.some((name) => name === apiName);

export const MEASURES = ["recency", "frequency", "monetary"] as const;
export type Measure = (typeof MEASURES)[number];

export const SEGMENTATION_LIMITS = {
  /** Published and unpublished ones together. */
  used: 5,
  drafts: 20,
  labels: 8,
  name: 50,
  description: 500,
  minScore: 3,
  maxScore: 5,
} as const;
export const RECOUNT_HOURS = 24;

const fieldName = z.string().min(1).max(100);
const score = z.number().int().min(1).max(SEGMENTATION_LIMITS.maxScore);
const range = z.tuple([score, score]).refine(([from, to]) => from <= to);
export type ScoreRange = readonly [number, number];
const bounds = z.array(z.number().finite()).max(SEGMENTATION_LIMITS.maxScore - 1);

/** How three measures become scores and names; shared by everything that scores this way. */
export const scoringShape = (minScore: number) => ({
  maxScore: z.number().int().min(minScore).max(SEGMENTATION_LIMITS.maxScore),
  method: z.enum(["automatic", "manual"]),
  /**
   * Of the manual method: what the scores from the best down to 2 ask for, "at most so many days
   * ago" for recency and "at least" for the others. What meets none gets a 1.
   */
  bounds: z.strictObject({ recency: bounds, frequency: bounds, monetary: bounds }),
  labels: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(64),
        name: z.string().trim().min(1).max(50),
        recency: range,
        frequency: range,
        monetary: range,
      }),
    )
    .max(SEGMENTATION_LIMITS.labels),
});
/** Whatever is scored by recency, frequency and monetary value. */
export type ScoringInput = Pick<SegmentationInput, "maxScore" | "method" | "bounds" | "labels">;

export const segmentationSchema = z.strictObject({
  name: z.string().trim().min(1).max(SEGMENTATION_LIMITS.name),
  description: z.string().trim().max(SEGMENTATION_LIMITS.description),
  /** The records that get a segment; null stands for all of them. */
  module: fieldName,
  criteria: criteriaSchema.nullable(),
  /** The records that are counted, and their lookup to the first ones. */
  source: fieldName,
  sourceCriteria: criteriaSchema.nullable(),
  link: fieldName,
  /** A date of the counted record. */
  recencyField: fieldName,
  /** A number of the record itself; null counts the records. */
  frequencyField: fieldName.nullable(),
  /** An amount of the counted record. */
  monetaryField: fieldName,
  ...scoringShape(SEGMENTATION_LIMITS.minScore),
});
export type SegmentationInput = z.infer<typeof segmentationSchema>;
export type SegmentLabel = SegmentationInput["labels"][number];

/** One count of all records. A restart begins it again; what is already right is not written. */
export interface SegmentationRun {
  id: string;
  startedAt: string;
  done: number;
  total: number;
  finishedAt: string | null;
}
export type SegmentationStatus = "draft" | "published" | "unpublished";
export interface Segmentation extends SegmentationInput {
  id: string;
  status: SegmentationStatus;
  /** Zone in which the days of its dates and conditions begin. */
  timeZone: string;
  /** Grows when the scores so far no longer mean the same; those of another epoch are not shown. */
  epoch: number;
  revision: number;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
  run: SegmentationRun | null;
}

export type Scores = readonly [recency: number, frequency: number, monetary: number];
/** What the last count found for one record; its server-only field holds this. */
export interface StoredSegment {
  id: string;
  epoch: number;
  scores: Scores;
  /** The scores it had before these ones. */
  previous: Scores | null;
  lastDay: string;
  count: number;
  /** In the home currency. */
  total: number;
}
/** The segment of one record for its page. */
export interface RecordSegment {
  segmentation: string;
  label: string | null;
  scores: Scores;
  previous: Scores | null;
  source: string;
  countedAt: string | null;
  /** Left out for a reader who may not see every record behind it. */
  details?: { lastDay: string; count: number; total: number };
}

/** What a segmentation can be built from. */
export interface SegmentSource {
  module: string;
  links: string[];
  dates: string[];
  amounts: string[];
}
export interface SegmentChoice {
  module: string;
  sources: SegmentSource[];
  numbers: string[];
}

/** The first label whose three ranges hold the scores. */
export const labelOf = (labels: readonly SegmentLabel[], scores: Scores): SegmentLabel | null =>
  labels.find((label) =>
    MEASURES.every((measure, index) => {
      const [from, to] = label[measure];
      const value = scores[index] as number;
      return value >= from && value <= to;
    }),
  ) ?? null;

const STANDARD: Readonly<Record<string, readonly [ScoreRange, ScoreRange, ScoreRange]>> = {
  champion: [
    [4, 5],
    [4, 5],
    [4, 5],
  ],
  loyal: [
    [2, 3],
    [4, 5],
    [4, 5],
  ],
  promising: [
    [3, 5],
    [1, 2],
    [1, 1],
  ],
  recent: [
    [4, 5],
    [1, 3],
    [1, 5],
  ],
  attention: [
    [2, 3],
    [2, 3],
    [2, 3],
  ],
  sleeping: [
    [2, 3],
    [1, 1],
    [2, 3],
  ],
  leaving: [
    [1, 1],
    [4, 5],
    [4, 5],
  ],
  lost: [
    [1, 1],
    [1, 1],
    [1, 1],
  ],
};
export const STANDARD_LABELS = Object.keys(STANDARD) as readonly StandardLabel[];
export type StandardLabel =
  | "champion"
  | "loyal"
  | "promising"
  | "recent"
  | "attention"
  | "sleeping"
  | "leaving"
  | "lost";
/** Ranges of a ready-made label, squeezed into a smaller scale. */
export function standardRanges(
  label: StandardLabel,
  maxScore: number,
): Pick<SegmentLabel, Measure> {
  const [recency, frequency, monetary] = (
    STANDARD[label] as readonly [ScoreRange, ScoreRange, ScoreRange]
  ).map((range) => range.map((value) => Math.ceil((value * maxScore) / 5)) as [number, number]) as [
    [number, number],
    [number, number],
    [number, number],
  ];
  return { recency, frequency, monetary };
}

/**
 * Scores of the automatic method: the values in order, best first, in as many equal parts as
 * there are scores. Equal values get the same, better score.
 */
export function rankedScores(values: readonly number[], maxScore: number): Map<number, number> {
  const sorted = Float64Array.from(values).sort();
  const scores = new Map<number, number>();
  for (let index = sorted.length - 1; index >= 0; index--) {
    const value = sorted[index] as number;
    if (scores.has(value)) continue;
    const better = sorted.length - 1 - index;
    scores.set(value, maxScore - Math.floor((better * maxScore) / sorted.length));
  }
  return scores;
}

/** Score of the manual method; `bounds` go from the best score down. */
export function boundScore(value: number, bounds: readonly number[], lowIsGood: boolean): number {
  const at = bounds.findIndex((bound) => (lowIsGood ? value <= bound : value >= bound));
  return at < 0 ? 1 : bounds.length + 1 - at;
}
