import { z } from "zod";
import { criteriaSchema } from "../automation/model";
import { isAbmField } from "./abm";
import { type FieldDefinition, type FieldValue, isCalculated } from "./contract";
import { isSegmentField } from "./segmentation";
import { OWN_TERRITORY_FIELD, TERRITORY_FIELD } from "./territories";

/**
 * Scoring rules. Client-safe.
 *
 * A rule gives or takes points for what a record says (field rules) and, for people, for what
 * happened with them (signal rules). Every record keeps the points of each rule, so a rule that
 * is switched off keeps its last result and a deleted one disappears from every record at once.
 */
export const SCORING_MODULES = ["Leads", "Contacts", "Accounts", "Deals"] as const;
export type ScoringModule = (typeof SCORING_MODULES)[number];

/** Modules whose records are people; only they have signals. */
export const PEOPLE_MODULES: ReadonlySet<string> = new Set(["Leads", "Contacts"]);

/** What the application itself records about a person. Opened mail is not: no mailbox reports it. */
export const SCORING_SIGNALS = [
  "call_received",
  "call_made",
  "call_missed",
  "meeting_added",
  "task_completed",
  "campaign_added",
  "campaign_responded",
  "webform_submitted",
  "appointment_booked",
  "case_created",
] as const;
/** Also a signal an administrator made (ADR 0039), by the key `custom:<id>`. */
export type ScoringSignal = (typeof SCORING_SIGNALS)[number] | `custom:${string}`;
export const isCustomSignal = (signal: string): signal is `custom:${string}` =>
  signal.startsWith("custom:");
const scoringSignal = z.custom<ScoringSignal>(
  (value) =>
    typeof value === "string" &&
    ((SCORING_SIGNALS as readonly string[]).includes(value) ||
      /^custom:[0-9a-f-]{36}$/.test(value)),
);
const MAX_SIGNAL_RULES = SCORING_SIGNALS.length + 50;

export const SCORE_FIELDS = ["Score", "Positive_Score", "Negative_Score"] as const;
export const TOUCH_POINT_FIELDS = [
  "Touch_Point_Score",
  "Touch_Point_Positive_Score",
  "Touch_Point_Negative_Score",
] as const;
const SCORE_NAMES: ReadonlySet<string> = new Set([...SCORE_FIELDS, ...TOUCH_POINT_FIELDS]);
export const isScoreField = (apiName: string) => SCORE_NAMES.has(apiName);

export const MAX_POINTS = 100;
export const MAX_CRITERIA_PER_RULE = 30;
export const MAX_RULES_PER_MODULE = 50;
export const MAX_ACTIVE_RULES_PER_MODULE = 25;

const points = z
  .number()
  .int()
  .min(-MAX_POINTS)
  .max(MAX_POINTS)
  .refine((value) => value !== 0);
const id = z.string().min(1).max(64);

export const scoringRuleSchema = z.strictObject({
  name: z.string().trim().min(1).max(25),
  description: z.string().trim().max(500),
  module: z.enum(SCORING_MODULES),
  active: z.boolean(),
  fieldRules: z
    .array(z.strictObject({ id, criteria: criteriaSchema, points }))
    .max(MAX_CRITERIA_PER_RULE),
  signalRules: z.array(z.strictObject({ id, signal: scoringSignal, points })).max(MAX_SIGNAL_RULES),
});
export type ScoringRuleInput = z.infer<typeof scoringRuleSchema>;

/** One pass over the records that were there before the rule. */
export interface ScoringRun {
  id: string;
  startedBy: string;
  startedAt: string;
  done: number;
  total: number;
  /** The last record that was scored; a restart goes on after it. */
  cursor: string | null;
  finishedAt: string | null;
}

export interface ScoringRule extends ScoringRuleInput {
  id: string;
  /** Zone in which the days of its criteria begin. */
  timeZone: string;
  revision: number;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
  run: ScoringRun | null;
}

/** Points of one rule: positive, negative, and the part of both that came from signals. */
export interface ScoreParts {
  positive: number;
  negative: number;
  touchPositive: number;
  touchNegative: number;
}
export interface RecordRuleScore extends ScoreParts {
  ruleId: string;
  ruleName: string;
  active: boolean;
}

export const NO_SCORE: ScoreParts = {
  positive: 0,
  negative: 0,
  touchPositive: 0,
  touchNegative: 0,
};

export const addScores = (parts: readonly ScoreParts[]): ScoreParts =>
  parts.reduce(
    (sum, part) => ({
      positive: sum.positive + part.positive,
      negative: sum.negative + part.negative,
      touchPositive: sum.touchPositive + part.touchPositive,
      touchNegative: sum.touchNegative + part.touchNegative,
    }),
    NO_SCORE,
  );

/** The score fields of a record; null until a rule has scored it. */
export function scoreFields(module: string, score: ScoreParts | null): Record<string, FieldValue> {
  const value = (pick: (parts: ScoreParts) => number) => (score ? pick(score) : null);
  return {
    Score: value((parts) => parts.positive + parts.negative),
    Positive_Score: value((parts) => parts.positive),
    Negative_Score: value((parts) => parts.negative),
    ...(PEOPLE_MODULES.has(module)
      ? {
          Touch_Point_Score: value((parts) => parts.touchPositive + parts.touchNegative),
          Touch_Point_Positive_Score: value((parts) => parts.touchPositive),
          Touch_Point_Negative_Score: value((parts) => parts.touchNegative),
        }
      : {}),
  };
}

const COMPARED_TYPES: ReadonlySet<string> = new Set([
  "text",
  "textarea",
  "email",
  "phone",
  "website",
  "autonumber",
  "picklist",
  "multiselectpicklist",
  "boolean",
  "integer",
  "bigint",
  "currency",
  "double",
  "date",
  "datetime",
  "ownerlookup",
]);
/** Values that are worked out while reading, or kept outside the record. */
const NOT_STORED: ReadonlySet<string> = new Set([
  "Tag",
  "Locked__s",
  "Sales_Cycle_Duration",
  "Overall_Sales_Duration",
  TERRITORY_FIELD,
  OWN_TERRITORY_FIELD,
]);

/** Whether the record itself holds the value: no formula, rollup, score, segment or label. */
export const isStored = (field: FieldDefinition | undefined): boolean =>
  field !== undefined &&
  !isCalculated(field) &&
  !isScoreField(field.apiName) &&
  !isSegmentField(field.apiName) &&
  !isAbmField(field.apiName);

/**
 * Fields a field rule may ask about: values stored in the record itself, so that a score can only
 * change when the record does. Formulas and rollups change with the clock and with other records, so
 * they are left out like the names of linked records and the scores themselves.
 */
export const isScorable = (field: FieldDefinition): boolean =>
  COMPARED_TYPES.has(field.dataType) &&
  (!field.acceptsJsonArray || field.dataType === "multiselectpicklist") &&
  (field.custom === true || !NOT_STORED.has(field.apiName)) &&
  isStored(field);
