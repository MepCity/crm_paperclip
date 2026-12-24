import { z } from "zod";
import { fiscalSpanOf } from "../format";
import type { Criteria } from "../records/contract";

/** Partner programs: what a program asks for, gives and how a period counts (ADR 0047). */
export const PARTNER_LIMITS = {
  tiers: 3,
  requirements: 20,
  benefits: 30,
  text: 1000,
  note: 500,
  /** Companies one call adds. */
  companies: 100,
} as const;

export const CYCLES = ["month", "quarter", "half", "year"] as const;
export type Cycle = (typeof CYCLES)[number];
export const REQUIREMENT_KINDS = ["count", "sum", "average"] as const;

const id = z.uuid();
const name = z.string().trim().min(1, "required").max(100, "tooLong");
const text = z.string().trim().max(PARTNER_LIMITS.text, "tooLong").default("");
const apiName = z.string().min(1, "required").max(100);
const amount = z.number().finite().min(-1e12, "number").max(1e12, "number").nullable();

const requirementSchema = z
  .strictObject({
    id,
    name,
    description: text,
    module: apiName,
    criteria: z.custom<Criteria>().nullable(),
    count: z.enum(REQUIREMENT_KINDS),
    /** The number that is added up; null while records are counted. */
    field: apiName.nullable(),
    /** The day a record counts on. */
    dateField: apiName,
    min: amount,
    max: amount,
  })
  .refine((one) => one.min !== null || one.max !== null, { path: ["min"], error: "target" })
  .refine((one) => one.min === null || one.max === null || one.min <= one.max, {
    path: ["max"],
    error: "order",
  })
  .refine((one) => (one.count === "count") === (one.field === null), {
    path: ["field"],
    error: "required",
  });
export type Requirement = z.infer<typeof requirementSchema>;

const tierSchema = z.strictObject({
  id,
  name: z.string().trim().max(100, "tooLong"),
  /** Whether every requirement has to be met, or one of them. */
  match: z.enum(["all", "any"]),
  requirements: z.array(requirementSchema).max(PARTNER_LIMITS.requirements, "tooMany"),
});
export type Tier = z.infer<typeof tierSchema>;

const benefitSchema = z.strictObject({
  id,
  name,
  description: text,
  kind: z.enum(["text", "number"]),
  /** What each tier gives, by the id of the tier. */
  values: z.record(id, z.string().trim().max(200, "tooLong")),
});
export type Benefit = z.infer<typeof benefitSchema>;

const unique = (values: readonly string[]) => new Set(values).size === values.length;

export const programInputSchema = z
  .strictObject({
    name,
    description: text,
    kind: z.enum(["flat", "tiered"]),
    cycle: z.enum(CYCLES),
    startMonth: z.number().int().min(1).max(12),
    stayCycles: z.number().int().min(1).max(4),
    /** The lowest first. */
    tiers: z.array(tierSchema).min(1, "required").max(PARTNER_LIMITS.tiers, "tooMany"),
    benefits: z.array(benefitSchema).max(PARTNER_LIMITS.benefits, "tooMany"),
  })
  .superRefine((program, ctx) => {
    const fail = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    const { tiers, benefits } = program;
    if (program.kind === "flat" && tiers.length !== 1) fail(["tiers"], "tooMany");
    if (program.kind === "tiered") {
      for (const [index, tier] of tiers.entries())
        if (!tier.name) fail(["tiers", index, "name"], "required");
      if (!unique(tiers.map((tier) => tier.name.toLocaleLowerCase("tr")))) fail(["tiers"], "taken");
    }
    if (!unique([...tiers, ...benefits, ...tiers.flatMap((t) => t.requirements)].map((x) => x.id)))
      fail(["tiers"], "taken");
    for (const [index, benefit] of benefits.entries())
      for (const [tier, value] of Object.entries(benefit.values)) {
        if (!tiers.some((one) => one.id === tier)) fail(["benefits", index], "gone");
        else if (benefit.kind === "number" && value && !Number.isFinite(Number(value)))
          fail(["benefits", index], "number");
      }
  });
export type ProgramInput = z.infer<typeof programInputSchema>;
export interface Program extends ProgramInput {
  id: string;
  status: "active" | "inactive";
  portalByTier: boolean;
}

export interface Span {
  from: string;
  to: string;
}
const MONTHS: Record<Cycle, number> = { month: 1, quarter: 3, half: 6, year: 12 };
const day = (year: number, month: number, date: number) =>
  new Date(Date.UTC(year, month, date)).toISOString().slice(0, 10);

/** The period of a program that `value` lies in, or the one `back` periods before it. */
export function cycleOf(
  { cycle, startMonth }: Pick<Program, "cycle" | "startMonth">,
  value: string,
  back = 0,
): Span {
  const months = MONTHS[cycle];
  const { from } = fiscalSpanOf({ kind: "standard", startMonth, yearName: "start" }, "year", value);
  const [year = 0, month = 1] = value.split("-").map(Number);
  const [firstYear = 0, firstMonth = 1] = from.split("-").map(Number);
  const since = (year - firstYear) * 12 + month - firstMonth;
  const start = firstMonth - 1 + (Math.floor(since / months) - back) * months;
  return { from: day(firstYear, start, 1), to: day(firstYear, start + months, 0) };
}

/** What the records of one partner give for one requirement, by day. */
export type Collected = readonly { day: string; value: number }[];

export interface Outcome {
  requirementId: string;
  /** Null: an average of no records. */
  value: number | null;
  met: boolean;
}

const decimals = (value: number) => Math.min(String(value).split(".")[1]?.length ?? 0, 10);

/** The value of a requirement in a period, without the dust of binary fractions. */
export function measured(kind: Requirement["count"], rows: Collected, span: Span): number | null {
  const values = rows
    .filter((row) => row.day >= span.from && row.day <= span.to)
    .map((row) => row.value);
  if (kind === "count") return values.length;
  if (kind === "average" && !values.length) return null;
  const sum = Number(
    values.reduce((a, b) => a + b, 0).toFixed(Math.max(0, ...values.map(decimals))),
  );
  return kind === "sum" ? sum : Number((sum / values.length).toFixed(2));
}

export const isMet = (value: number | null, { min, max }: Pick<Requirement, "min" | "max">) =>
  value !== null && (min === null || value >= min) && (max === null || value <= max);

export interface TierOutcome {
  tierId: string;
  met: boolean;
  requirements: Outcome[];
}

/** A tier that asks for nothing is met. */
export function tierOutcome(
  tier: Tier,
  collected: (requirement: Requirement) => Collected,
  span: Span,
): TierOutcome {
  const requirements = tier.requirements.map((one) => {
    const value = measured(one.count, collected(one), span);
    return { requirementId: one.id, value, met: isMet(value, one) };
  });
  const met = requirements.map((one) => one.met);
  return {
    tierId: tier.id,
    met: !met.length || (tier.match === "all" ? met.every(Boolean) : met.some(Boolean)),
    requirements,
  };
}

export type Advice = { kind: "raise" | "lower"; tierId: string } | { kind: "keep" };

/**
 * What the numbers speak for; a person decides. Up: the last whole period met a higher tier. Down:
 * the tier was missed in as many whole periods in a row as the program allows.
 */
export function adviceFor(
  tiers: readonly Pick<Tier, "id">[],
  tierId: string,
  /** Whole periods, the latest first; only those since the partner came to its tier. */
  past: readonly { tiers: readonly TierOutcome[]; counts: boolean }[],
  stayCycles: number,
): Advice {
  const at = tiers.findIndex((tier) => tier.id === tierId);
  const last = past[0];
  if (!last || at < 0) return { kind: "keep" };
  const met = tiers.map((tier) => last.tiers.some((one) => one.tierId === tier.id && one.met));
  const best = met.lastIndexOf(true);
  const higher = tiers[best];
  if (best > at && higher) return { kind: "raise", tierId: higher.id };
  const missed = past
    .slice(0, stayCycles)
    .filter((one) => one.counts && one.tiers.some((t) => t.tierId === tierId && !t.met)).length;
  const lower = tiers[Math.max(0, met.lastIndexOf(true, at - 1))];
  return at > 0 && lower && missed >= stayCycles
    ? { kind: "lower", tierId: lower.id }
    : { kind: "keep" };
}
