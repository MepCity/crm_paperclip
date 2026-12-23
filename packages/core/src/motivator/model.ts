import { z } from "zod";
import { type FiscalYearSettings, fiscalSpanOf } from "../format";
import type { Criteria, FieldDefinition } from "../records/contract";

/** Measures, targets, teams and games of Motivator. Client-safe. */

export const MOTIVATOR_LIMITS = {
  kpis: 30,
  targets: 50,
  entries: 10,
  teams: 50,
  members: 100,
  runningGames: 10,
  gameKpis: 5,
  participants: 100,
  gameTeams: 15,
  rounds: 60,
  channels: 20,
  slides: 20,
  /** How long one slide of a channel stays, in seconds. */
  shortest: 5,
  longest: 600,
} as const;
export const BADGES = ["star", "rocket", "medal", "trophy", "target", "flame"] as const;
export type Badge = (typeof BADGES)[number];
export const TARGET_UNITS = ["day", "week", "month", "year"] as const;
export type TargetUnit = (typeof TARGET_UNITS)[number];
export const REPEAT_UNITS = ["day", "week", "month"] as const;
export type RepeatUnit = (typeof REPEAT_UNITS)[number];

export type KpiPoints = { kind: "fixed"; value: number } | { kind: "field"; field: string };
export interface KpiInput {
  name: string;
  module: string;
  /** The date field that says when a record counts. */
  timeField: string;
  /** The user field that says for whom it counts. */
  recipient: string;
  criteria: Criteria | null;
  points: KpiPoints;
}
export interface Kpi extends KpiInput {
  id: string;
}
/** What the numbers of a measure are. */
export type Measure = "points" | "number" | "money";
export interface TargetInput {
  name: string;
  kpiId: string;
  unit: TargetUnit;
  badge: Badge;
  /** `company`, `role:<id>`, `team:<id>` or `user:<id>`. */
  entries: { node: string; amount: number }[];
}
export interface Target extends TargetInput {
  id: string;
}
export interface TeamInput {
  name: string;
  /** Leads see their team; their own points do not count for it. */
  leadId: string | null;
  members: string[];
}
export interface Team extends TeamInput {
  id: string;
}
export interface GameInput {
  name: string;
  description: string;
  kind: "users" | "teams";
  kpis: string[];
  /** Ids of users or of teams. */
  participants: string[];
  /** Users who may look on besides the participants. */
  viewers: string[];
  from: string;
  to: string;
  repeat: { unit: RepeatUnit; rounds: number } | null;
}
export interface Game extends GameInput {
  id: string;
  endedOn: string | null;
}
/** Whether a slide of this kind needs a period of its own. */
export const byPeriod = (kind: SlideKind): boolean => kind === "kpi" || kind === "leaderboard";
/** What a slide of a channel shows, taken from its source each time the numbers are read. */
export const SLIDE_KINDS = ["kpi", "leaderboard", "target", "game"] as const;
export type SlideKind = (typeof SLIDE_KINDS)[number];
export interface SlideInput {
  kind: SlideKind;
  /** The KPI of a number or a leaderboard, the target or the game. */
  id: string;
  /** The period of a number or a leaderboard; targets and games have their own. */
  unit: TargetUnit | null;
  seconds: number;
}
export interface ChannelInput {
  name: string;
  slides: SlideInput[];
  /** Every member of the organization may open it, not only `viewers`. */
  everyone: boolean;
  viewers: string[];
}
export interface Channel extends ChannelInput {
  id: string;
  /** Who saved it last: the channel shares no number this person may not see. */
  sharedBy: string;
}
export type GameState = "upcoming" | "running" | "completed";

const name = z.string().trim().min(1, "required").max(100, "limit");
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "invalid")
  .refine((value) => addDays(value, 0) === value, "invalid");
const amount = z.number("required").positive("positive").max(1e12, "limit");
const field = z.string().min(1, "required").max(100, "invalid");
const ids = (max: number) =>
  z
    .array(z.string().min(1).max(100))
    .max(max, "limit")
    .transform((list) => [...new Set(list)]);

export const kpiInputSchema = z.strictObject({
  name,
  module: field,
  timeField: field,
  recipient: field,
  criteria: z.custom<Criteria>((value) => typeof value === "object" && value !== null).nullable(),
  points: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("fixed"), value: amount }),
    z.strictObject({ kind: z.literal("field"), field }),
  ]),
});
export const targetInputSchema = z.strictObject({
  name,
  kpiId: z.uuid("required"),
  unit: z.enum(TARGET_UNITS),
  badge: z.enum(BADGES),
  entries: z
    .array(
      z.strictObject({
        node: z.string().regex(/^(company|(role|team|user):[0-9a-zA-Z-]{1,100})$/, "required"),
        amount,
      }),
    )
    .min(1, "required")
    .max(MOTIVATOR_LIMITS.entries, "limit"),
});
export const teamInputSchema = z.strictObject({
  name,
  leadId: z.string().min(1).max(100).nullable(),
  members: ids(MOTIVATOR_LIMITS.members).refine((list) => list.length > 0, "required"),
});
export const gameInputSchema = z.strictObject({
  name,
  description: z.string().trim().max(500, "limit"),
  kind: z.enum(["users", "teams"]),
  kpis: ids(MOTIVATOR_LIMITS.gameKpis).refine((list) => list.length > 0, "required"),
  participants: ids(MOTIVATOR_LIMITS.participants).refine((list) => list.length > 1, "two"),
  viewers: ids(MOTIVATOR_LIMITS.participants),
  from: day,
  to: day,
  repeat: z
    .strictObject({
      unit: z.enum(REPEAT_UNITS),
      rounds: z
        .number("required")
        .int("invalid")
        .min(2, "rounds")
        .max(MOTIVATOR_LIMITS.rounds, "rounds"),
    })
    .nullable(),
});

export const channelInputSchema = z.strictObject({
  name,
  slides: z
    .array(
      z
        .strictObject({
          kind: z.enum(SLIDE_KINDS),
          id: z.uuid("required"),
          unit: z.enum(TARGET_UNITS).nullable(),
          seconds: z
            .number("seconds")
            .int("seconds")
            .min(MOTIVATOR_LIMITS.shortest, "seconds")
            .max(MOTIVATOR_LIMITS.longest, "seconds"),
        })
        .refine(({ kind, unit }) => (unit !== null) === byPeriod(kind), "required"),
    )
    .min(1, "required")
    .max(MOTIVATOR_LIMITS.slides, "limit"),
  everyone: z.boolean(),
  viewers: ids(MOTIVATOR_LIMITS.participants),
});

const utc = (value: string) => new Date(`${value}T00:00:00Z`);
const text = (date: Date) => date.toISOString().slice(0, 10);
export function addDays(value: string, days: number): string {
  const date = utc(value);
  if (!Number.isFinite(date.getTime())) return "";
  date.setUTCDate(date.getUTCDate() + days);
  return text(date);
}
/** The same day `months` later, or the last day of that month when it is shorter. */
function addMonths(value: string, months: number): string {
  const [year = 0, month = 1, dayOfMonth = 1] = value.split("-").map(Number);
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return text(new Date(Date.UTC(year, month - 1 + months, Math.min(dayOfMonth, last))));
}
const shift = (value: string, unit: RepeatUnit, count: number) =>
  unit === "month" ? addMonths(value, count) : addDays(value, unit === "week" ? count * 7 : count);

export interface Span {
  from: string;
  to: string;
}
/** The period a day lies in, the same one a report groups it into. */
export function periodOf(unit: TargetUnit, value: string, fiscalYear: FiscalYearSettings): Span {
  if (unit === "day") return { from: value, to: value };
  if (unit === "week") {
    const from = addDays(value, -((utc(value).getUTCDay() + 6) % 7));
    return { from, to: addDays(from, 6) };
  }
  if (unit === "month") {
    const from = `${value.slice(0, 7)}-01`;
    return { from, to: addDays(addMonths(from, 1), -1) };
  }
  const { from, to } = fiscalSpanOf(fiscalYear, "year", value);
  return { from, to };
}

type Schedule = Pick<GameInput, "from" | "to" | "repeat"> & { endedOn?: string | null };
/** The rounds of a game in order; a game that was ended early stops on that day. */
export function roundsOf({ from, to, repeat, endedOn }: Schedule): Span[] {
  const rounds = Array.from({ length: repeat?.rounds ?? 1 }, (_, index) => ({
    from: repeat ? shift(from, repeat.unit, index) : from,
    // Counted from the day after, so a game over a whole month always ends with the month.
    to: repeat ? addDays(shift(addDays(to, 1), repeat.unit, index), -1) : to,
  }));
  if (!endedOn) return rounds;
  return rounds
    .filter((round) => round.from <= endedOn)
    .map((round) => (round.to > endedOn ? { ...round, to: endedOn } : round));
}
/** Whether every round is over before the next one starts. */
export const roundsFit = (schedule: Schedule): boolean => {
  const rounds = roundsOf(schedule);
  return rounds.every((round, index) => round.to < (rounds[index + 1]?.from ?? "9999"));
};
export function gameState(game: Schedule, today: string): GameState {
  if (game.endedOn || (roundsOf(game).at(-1)?.to ?? "") < today) return "completed";
  return game.from > today ? "upcoming" : "running";
}

export type TargetState = "achieved" | "on_track" | "off_track" | "missed";
/** On track: at least the share of the target that the days so far stand for. */
export function targetState(
  achieved: number,
  goal: number,
  { from, to }: Span,
  today: string,
): TargetState {
  if (achieved >= goal) return "achieved";
  if (to < today) return "missed";
  const days = (a: string, b: string) => (utc(b).getTime() - utc(a).getTime()) / 86_400_000 + 1;
  return achieved >= (goal * days(from, today)) / days(from, to) ? "on_track" : "off_track";
}

/** Places of equal points are shared: 1, 1, 3. */
export function ranked<T extends { name: string; points: number }>(
  rows: readonly T[],
): (T & { rank: number })[] {
  const sorted = [...rows].sort(
    (a, b) => b.points - a.points || a.name.localeCompare(b.name, "tr"),
  );
  let rank = 0;
  return sorted.map((row, index) => {
    if (row.points !== sorted[index - 1]?.points) rank = index + 1;
    return { ...row, rank };
  });
}

/** Fields that name one user of the organization. */
export const isRecipientField = ({ dataType, acceptsJsonArray }: FieldDefinition): boolean =>
  dataType === "ownerlookup" && !acceptsJsonArray;
export const kpiMeasure = (
  points: KpiPoints,
  fields: readonly Pick<FieldDefinition, "apiName" | "dataType">[],
): Measure =>
  points.kind === "fixed"
    ? "points"
    : fields.find((one) => one.apiName === points.field)?.dataType === "currency"
      ? "money"
      : "number";
