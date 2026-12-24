import { z } from "zod";
import type { Criteria, FieldDefinition } from "../records/contract";
import { PARTNER_COMPANIES, PARTNER_FIELD } from "../records/partners";

/** Incentive plans and what comes out of them (ADR 0045, ADR 0057). Client-safe. */

/** Who earns: people of the organization, or partner companies. */
export type Audience = "users" | "partners";

export const INCENTIVE_LIMITS = {
  plans: 100,
  /** As in the reference. */
  tiers: 4,
  steps: 10,
  products: 500,
  sets: 50,
  recipients: 200,
  /** Longest calendar of a plan. */
  years: 2,
  windowDays: 3650,
  amount: 1e12,
} as const;

export const PLAN_TYPES = ["transaction", "quota"] as const;
export type PlanType = (typeof PLAN_TYPES)[number];
export const PLAN_BASES = ["total", "items"] as const;
export type PlanBasis = (typeof PLAN_BASES)[number];
export const EVENT_WHEN = ["both", "create", "edit"] as const;
export type EventWhen = (typeof EVENT_WHEN)[number];
export const STRUCTURE_KINDS = ["fixed", "tier_flat", "tier_marginal", "tier_prorated"] as const;
export type StructureKind = (typeof STRUCTURE_KINDS)[number];
export const ITEM_AMOUNTS = ["Total_After_Discount", "Total", "Net_Total"] as const;
export const QUOTA_PERIODS = ["period", "quarter", "year", "plan"] as const;
export type QuotaPeriod = (typeof QUOTA_PERIODS)[number];

export interface Tier {
  /** Null for the last tier without an end. */
  upTo: number | null;
  value: number | null;
}
export interface Structure {
  kind: StructureKind;
  /** Whether a value is a share of what was sold or an amount in the home currency. */
  value: "percent" | "amount";
  /** The value of a fixed structure. */
  amount: number | null;
  tiers: Tier[];
}
export interface PlanSet {
  name: string;
  /** Null stands for everything that no other set names. */
  products: { id: string; name: string }[] | null;
  structure: Structure;
}
export interface PlanPerson {
  kind: "user" | "role" | "group";
  id: string;
}
export interface ApprovalStep extends PlanPerson {
  /** Whether one member of a role or group is enough. */
  mode: "any" | "all";
}
export interface Approval {
  steps: ApprovalStep[];
  method: "any" | "all";
  order: "sequential" | "parallel";
  /** Whether people may approve their own incentive. */
  allowSelf: boolean;
}
/** Partner companies that earn by a plan: those of a program, or chosen ones (ADR 0057). */
export type PartnerScope =
  | {
      kind: "program";
      programId: string;
      /** Tiers of the program; none stands for all of them. */
      tiers: string[];
    }
  | { kind: "companies"; companies: string[] };
export interface PlanInput {
  name: string;
  code: string;
  description: string;
  type: PlanType;
  basis: PlanBasis;
  event: {
    module: string;
    when: EventWhen;
    criteria: Criteria | null;
    /** The field that says on which day a sale counts; null for the day the conditions were met. */
    dateField: string | null;
    recipientField: string;
    amountField: string | null;
    /** The table of products, and the column of it that is paid for. */
    itemsField: string | null;
    itemAmount: (typeof ITEM_AMOUNTS)[number];
  };
  adjustment: {
    /** Days in which a changed sale is balanced. */
    days: number;
    from: "event" | "approval";
    clawback:
      | { kind: "unmet" }
      | { kind: "criteria"; criteria: Criteria | null }
      | { kind: "none" };
    clawbackApproval: boolean;
  };
  quota: {
    period: QuotaPeriod;
    measure: "amount" | "quantity";
    /** A fixed amount for everybody, or the target of the person in Forecasts. */
    target: { kind: "fixed"; amount: number | null } | { kind: "forecast" };
  } | null;
  /** One for plans on the whole amount, one or more for plans on products. */
  sets: PlanSet[];
  recipients: PlanPerson[];
  /** Set when partner companies earn and not people; `recipients` is empty then. */
  partners?: PartnerScope | undefined;
  approval: Approval;
  from: string;
  to: string;
}

const text = (most: number) => z.string().trim().max(most);
const day = z.iso.date();
const number = z.number().finite().min(0).max(INCENTIVE_LIMITS.amount).nullable();
const criteria = z
  .custom<Criteria>((value) => typeof value === "object" && value !== null)
  .nullable();
const person = { kind: z.enum(["user", "role", "group"]), id: z.guid() };
const structure = z.strictObject({
  kind: z.enum(STRUCTURE_KINDS),
  value: z.enum(["percent", "amount"]),
  amount: number,
  tiers: z.array(z.strictObject({ upTo: number, value: number })).max(INCENTIVE_LIMITS.tiers),
});
/** What a draft may hold. Whether it is complete is asked when the plan is activated. */
export const planInputSchema = z.strictObject({
  name: text(100).min(1),
  code: text(30).regex(/^[\p{L}\p{N}_-]*$/u),
  description: text(1000),
  type: z.enum(PLAN_TYPES),
  basis: z.enum(PLAN_BASES),
  event: z.strictObject({
    module: z.string().min(1).max(100),
    when: z.enum(EVENT_WHEN),
    criteria,
    dateField: z.string().max(100).nullable(),
    recipientField: z.string().max(100),
    amountField: z.string().max(100).nullable(),
    itemsField: z.string().max(100).nullable(),
    itemAmount: z.enum(ITEM_AMOUNTS),
  }),
  adjustment: z.strictObject({
    days: z.number().int().min(0).max(INCENTIVE_LIMITS.windowDays),
    from: z.enum(["event", "approval"]),
    clawback: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("unmet") }),
      z.strictObject({ kind: z.literal("criteria"), criteria }),
      z.strictObject({ kind: z.literal("none") }),
    ]),
    clawbackApproval: z.boolean(),
  }),
  quota: z
    .strictObject({
      period: z.enum(QUOTA_PERIODS),
      measure: z.enum(["amount", "quantity"]),
      target: z.discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("fixed"), amount: number }),
        z.strictObject({ kind: z.literal("forecast") }),
      ]),
    })
    .nullable(),
  sets: z
    .array(
      z.strictObject({
        name: text(100),
        products: z
          .array(z.strictObject({ id: z.string().min(1).max(100), name: z.string().max(300) }))
          .max(INCENTIVE_LIMITS.products)
          .nullable(),
        structure,
      }),
    )
    .min(1)
    .max(INCENTIVE_LIMITS.sets),
  recipients: z.array(z.strictObject(person)).max(INCENTIVE_LIMITS.recipients),
  partners: z
    .discriminatedUnion("kind", [
      z.strictObject({
        kind: z.literal("program"),
        programId: z.union([z.guid(), z.literal("")]),
        tiers: z.array(z.guid()).max(10),
      }),
      z.strictObject({
        kind: z.literal("companies"),
        companies: z.array(z.string().min(1).max(64)).max(INCENTIVE_LIMITS.recipients),
      }),
    ])
    .optional(),
  approval: z.strictObject({
    steps: z
      .array(z.strictObject({ ...person, mode: z.enum(["any", "all"]) }))
      .max(INCENTIVE_LIMITS.steps),
    method: z.enum(["any", "all"]),
    order: z.enum(["sequential", "parallel"]),
    allowSelf: z.boolean(),
  }),
  from: day,
  to: day,
});

/** The steps of the wizard, in the order of the reference. */
export const PLAN_STEPS = [
  "details",
  "event",
  "adjustment",
  "structure",
  "recipients",
  "approval",
  "calendar",
] as const;
export type PlanStep = (typeof PLAN_STEPS)[number];

/** Fields of the documents that hold products, by module. */
export const ITEM_FIELDS: Readonly<Record<string, string>> = {
  Quotes: "Quoted_Items",
  Sales_Orders: "Ordered_Items",
  Purchase_Orders: "Purchase_Items",
  Invoices: "Invoiced_Items",
};

const afterYears = (from: string, years: number) =>
  `${String(Number(from.slice(0, 4)) + years).padStart(4, "0")}${from.slice(4)}`;

/** Codes of what a structure lacks. `quota` bounds are percentages of the target. */
export function structureProblem(value: Structure, quantity: boolean): string | null {
  if (quantity && value.value === "percent") return "percent_quantity";
  if (value.kind === "fixed") return value.amount ? null : "required";
  if (!value.tiers.length) return "tiers";
  let lower = 0;
  for (const [index, tier] of value.tiers.entries()) {
    const last = index === value.tiers.length - 1;
    if (tier.value === null) return "tiers";
    if (tier.upTo === null) {
      if (!last) return "tiers";
      // The share of an endless tier that was used up cannot be told.
      if (value.kind === "tier_prorated" && value.value === "amount") return "last_tier_end";
    } else {
      if (tier.upTo <= lower) return "tier_order";
      if (last && !(value.kind === "tier_prorated" && value.value === "amount"))
        return "last_tier_open";
      lower = tier.upTo;
    }
  }
  return value.tiers.some((tier) => (tier.value ?? 0) > 0) ? null : "tiers";
}

/** What keeps a plan from being activated, by the step it belongs to. */
export function planProblems(plan: PlanInput): Partial<Record<PlanStep, string[]>> {
  const found: Partial<Record<PlanStep, string[]>> = {};
  const say = (step: PlanStep, code: string) => {
    const codes = found[step] ?? [];
    if (!codes.includes(code)) codes.push(code);
    found[step] = codes;
  };
  if (!plan.name) say("details", "required");
  if (!plan.code) say("details", "code");
  const items = plan.basis === "items";
  const { event } = plan;
  if (!event.criteria) say("event", "criteria");
  if (!event.recipientField) say("event", "recipient_field");
  if (items && !event.itemsField) say("event", "items_field");
  const needsAmount =
    !items &&
    (plan.type === "quota"
      ? plan.quota?.measure !== "quantity"
      : plan.sets.some(({ structure: one }) => one.kind !== "fixed" || one.value === "percent"));
  if (needsAmount && !event.amountField) say("event", "amount_field");
  const { clawback } = plan.adjustment;
  if (clawback.kind === "criteria" && !clawback.criteria) say("adjustment", "criteria");
  if (plan.type === "quota") {
    if (!plan.quota) say("structure", "quota");
    else if (plan.quota.target.kind === "fixed" && !plan.quota.target.amount)
      say("structure", "quota");
    else if (
      plan.quota.target.kind === "forecast" &&
      !["period", "quarter"].includes(plan.quota.period)
    )
      say("structure", "forecast_period");
    // Forecasts have targets of people only.
    if (plan.partners && plan.quota?.target.kind === "forecast")
      say("structure", "forecast_partner");
    if (plan.sets.length > 1) say("structure", "one_set");
  }
  const quantity = plan.type === "quota" && plan.quota?.measure === "quantity";
  for (const set of plan.sets) {
    const code = structureProblem(set.structure, quantity);
    if (code) say("structure", code);
    if (items && set.products && !set.products.length) say("structure", "products");
  }
  if (items) {
    const named = plan.sets.flatMap(({ products }) => products?.map(({ id }) => id) ?? []);
    if (new Set(named).size < named.length) say("structure", "product_twice");
    if (named.length > INCENTIVE_LIMITS.products) say("structure", "products_limit");
    if (plan.sets.filter(({ products }) => !products).length > 1) say("structure", "rest_twice");
  } else if (plan.sets.length > 1) say("structure", "one_set");
  const { partners } = plan;
  if (partners?.kind === "program") {
    if (!partners.programId) say("recipients", "program");
  } else if (partners ? !partners.companies.length : !plan.recipients.length)
    say("recipients", partners ? "companies" : "recipients");
  if (!plan.approval.steps.length) say("approval", "approvers");
  if (plan.to < plan.from) say("calendar", "order");
  else if (plan.to > afterYears(plan.from, INCENTIVE_LIMITS.years)) say("calendar", "too_long");
  return found;
}

export type PlanState = "draft" | "scheduled" | "active" | "ended";
export function planState(
  plan: { draft: boolean; from: string; to: string; endedOn: string | null },
  today: string,
): PlanState {
  if (plan.draft) return "draft";
  if (plan.endedOn !== null || plan.to < today) return "ended";
  return plan.from > today ? "scheduled" : "active";
}

/** Everything but this is fixed once a plan runs: what was promised is not changed afterwards. */
export const OPEN_WHILE_ACTIVE = ["name", "description", "recipients", "approval", "to"] as const;

export type CommissionState = "collecting" | "pending" | "approved" | "rejected" | "offset";
export type EntryKind = "earning" | "adjustment" | "clawback";
export type EntryState = "pending" | "approved" | "rejected" | "offset";
export type PaymentState = "open" | "paid";
export const HISTORY_KINDS = [
  "plan_created",
  "plan_changed",
  "plan_activated",
  "plan_ended",
  "earning",
  "adjustment",
  "clawback",
  "offset",
  "approve",
  "reject",
  "delegate",
  "approved",
  "resubmitted",
  "payment_created",
  "payment_paid",
  "payment_reopened",
] as const;
export type HistoryKind = (typeof HISTORY_KINDS)[number];

/** Fields that name the one person who earns. */
export const isEarnerField = ({
  dataType,
  acceptsJsonArray,
}: Pick<FieldDefinition, "dataType" | "acceptsJsonArray">): boolean =>
  dataType === "ownerlookup" && !acceptsJsonArray;

type Linking = Pick<FieldDefinition, "apiName" | "dataType" | "lookup">;
/**
 * Ways from a record to its partner company: a field that names it, or the deal of a document, as
 * `Deal_Name.Partner_Company`.
 */
export const partnerPaths = (fields: readonly Linking[]): string[] =>
  fields.flatMap(({ apiName, dataType, lookup }) =>
    dataType !== "lookup"
      ? []
      : lookup?.module === PARTNER_COMPANIES
        ? [apiName]
        : lookup?.module === "Deals"
          ? [`${apiName}.${PARTNER_FIELD}`]
          : [],
  );
export const audienceOf = (plan: Pick<PlanInput, "partners">): Audience =>
  plan.partners ? "partners" : "users";
