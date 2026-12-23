import { z } from "zod";
import { criteriaSchema } from "../automation/model";
import { addDays, type FiscalYearSettings, startOfZonedDay, zonedDay } from "../format";

/**
 * Assignment thresholds. Client-safe.
 *
 * A threshold limits how many records of a module an assignment rule may give to a person in a
 * day, a week or a month. What is over the limit goes to the default assignee.
 */
export const THRESHOLD_MODULES = ["Leads", "Contacts", "Accounts", "Deals", "Cases"] as const;
export type ThresholdModule = (typeof THRESHOLD_MODULES)[number];

export const THRESHOLD_PERIODS = ["day", "week", "month"] as const;
export type ThresholdPeriod = (typeof THRESHOLD_PERIODS)[number];

export const REDISTRIBUTION_UNITS = [
  "minutes",
  "hours",
  "days",
  "business_hours",
  "business_days",
] as const;
export type RedistributionUnit = (typeof REDISTRIBUTION_UNITS)[number];

export const MAX_THRESHOLDS = 200;
export const MAX_THRESHOLD_USERS = 200;

const id = z.string().min(1).max(64);
const count = z.number().int().min(1).max(100_000);
const span = z.strictObject({
  amount: z.number().int().min(1).max(1000),
  unit: z.enum(REDISTRIBUTION_UNITS),
});

export const thresholdSchema = z.strictObject({
  module: z.enum(THRESHOLD_MODULES),
  active: z.boolean(),
  period: z.enum(THRESHOLD_PERIODS),
  users: z
    .array(z.strictObject({ userId: id, max: count }))
    .min(1)
    .max(MAX_THRESHOLD_USERS),
  /** Old work a person may still have before new records stop coming. */
  backlog: z
    .strictObject({
      criteria: criteriaSchema.nullable(),
      ageDays: z.number().int().min(1).max(60),
      max: count,
    })
    .nullable(),
  defaultAssigneeId: id,
  /** Records that match are given out as if there were no threshold. */
  exemption: criteriaSchema.nullable(),
  /** Assignment rules and web forms always follow the threshold; these can be switched off. */
  applyTo: z.strictObject({ workflow: z.boolean(), api: z.boolean() }),
  redistribution: z
    .strictObject({
      every: span,
      /** Whom a waiting record is offered to again. */
      to: z.enum(["rule", "user"]),
      /** The longest time with the default assignee; after it the limits no longer count. */
      longest: span,
      after: z.discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("rule") }),
        z.strictObject({ kind: z.literal("users"), userIds: z.array(id).min(1).max(200) }),
      ]),
      /** Null takes the record that has waited longest first. */
      orderBy: z
        .strictObject({ field: z.string().min(1).max(100), order: z.enum(["asc", "desc"]) })
        .nullable(),
    })
    .nullable(),
});
export type ThresholdInput = z.infer<typeof thresholdSchema>;
export type ThresholdSpan = z.infer<typeof span>;

export interface AssignmentThreshold extends ThresholdInput {
  id: string;
  revision: number;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
  /** When waiting records were last offered again. */
  checkedAt: string;
  /** Who got the last record after the longest time; the next one follows. */
  lastUserId: string | null;
}

/** How the organization counts its days and weeks. Sunday is 0. */
export interface ThresholdCalendar {
  timeZone: string;
  weekStartsOn: number;
  /** Decides the fiscal years and quarters of conditions; the calendar year when omitted. */
  fiscalYear?: FiscalYearSettings | undefined;
}
/** Weeks begin on Monday until the organization saves its business hours. */
export const DEFAULT_WEEK_START = 1;

/** The instant at which the running day, week or month of the organization began. */
export function periodStart(
  now: number,
  period: ThresholdPeriod,
  { timeZone, weekStartsOn }: ThresholdCalendar,
): number {
  const today = zonedDay(now, timeZone);
  if (period === "month") return startOfZonedDay(`${today.slice(0, 8)}01`, timeZone);
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const back = period === "week" ? (weekday - weekStartsOn + 7) % 7 : 0;
  return startOfZonedDay(addDays(today, -back), timeZone);
}

export type PermitReason = "no_threshold" | "exempt" | "allowed" | "limit_reached" | "backlog";
/** Whether a person may get one more record of a module now. */
export interface AssignmentPermit {
  allow: boolean;
  reason: PermitReason;
  /** Null when nothing limits the person. */
  remaining: number | null;
  assigned: number;
  max: number | null;
  backlog: number;
  maxBacklog: number | null;
}
export interface ThresholdUserStats extends AssignmentPermit {
  userId: string;
}

/** What the chooser of an owner knows; the writer adds where the choice counts. */
export type ChosenOwner = Pick<RuleAssignment, "ruleId" | "calendar">;

/** Why a write names an owner: an assignment rule chose the person, not the writer. */
export interface RuleAssignment {
  ruleId: string;
  channel: "rule" | "webform" | "workflow" | "api";
  calendar: ThresholdCalendar;
  /** Gets the record when the default assignee is no longer a member. */
  fallbackOwnerId?: string;
  /** Refuse the write instead of giving the record to the default assignee. */
  strict?: boolean;
}
