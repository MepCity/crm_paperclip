import type { Approval, Structure } from "./model";
import { Ratio } from "./ratio";

/**
 * The arithmetic of incentives (ADR 0045). Pure and client-safe: it knows neither records nor
 * people, so another kind of recipient earns by the same rules.
 */

/** One slice of the calculation, for the explanation beside the result. */
export interface EarningPart {
  /** Bounds of the tier in the unit of the base; null for a fixed rate and an open end. */
  from: number | null;
  to: number | null;
  /** The part of the base that this slice pays for. */
  used: number;
  value: number;
  amount: number;
}
export interface Earning {
  amount: number;
  parts: EarningPart[];
}

export interface EarningInput {
  structure: Structure;
  /** What was sold, in the home currency or as a number of units. */
  base: number;
  /** How often a fixed amount is paid: 1 for a sale, the ordered quantity for a product. */
  times?: number;
  /** The target the bounds of the tiers are percentages of; absent when they are amounts. */
  target?: number;
  /** Decimals of the currency of the plan. */
  places: number;
}

const NOTHING: Earning = { amount: 0, parts: [] };

/**
 * What a base earns. A tier begins at its lower bound: exactly 10,000 reaches the tier from 10,000.
 * Nothing sold, or less than nothing, earns no share.
 */
export function earningOf({ structure, base, times = 1, target, places }: EarningInput): Earning {
  const sold = Ratio.of(base);
  const percent = structure.value === "percent";
  // A fixed amount for a sale does not ask how much was sold.
  const flat = structure.kind === "fixed" && !percent && target === undefined;
  if (flat ? times <= 0 : sold.compare(0) <= 0) return NOTHING;
  const parts: { part: Omit<EarningPart, "amount">; exact: Ratio }[] = [];

  if (structure.kind === "fixed") {
    if (target !== undefined && sold.compare(target) < 0) return NOTHING;
    const value = structure.amount ?? 0;
    parts.push({
      part: { from: null, to: null, used: base, value },
      exact: percent ? sold.percent(value) : Ratio.of(value).times(times),
    });
  } else {
    const bound = (value: number) =>
      target === undefined ? Ratio.of(value) : Ratio.of(target).percent(value);
    let lower = Ratio.of(0);
    const reached: { from: Ratio; to: Ratio | null; value: number }[] = [];
    for (const { upTo, value } of structure.tiers) {
      if (sold.compare(lower) < 0) break;
      const to = upTo === null ? null : bound(upTo);
      reached.push({ from: lower, to, value: value ?? 0 });
      if (!to) break;
      lower = to;
    }
    for (const { from, to, value } of structure.kind === "tier_flat"
      ? reached.slice(-1)
      : reached) {
      const end = to && sold.compare(to) > 0 ? to : sold;
      const used = structure.kind === "tier_flat" ? sold : end.minus(from);
      const exact = percent
        ? used.percent(value)
        : structure.kind === "tier_prorated" && to
          ? Ratio.of(value).times(used).over(to.minus(from))
          : Ratio.of(value);
      parts.push({
        part: {
          from: from.round(places),
          to: to?.round(places) ?? null,
          used: used.round(places),
          value,
        },
        exact,
      });
    }
  }
  return {
    // Rounded once, from the exact sum; the rounded slices may differ from it by a cent.
    amount: Ratio.sum(parts.map(({ exact }) => exact)).round(places),
    parts: parts.map(({ part, exact }) => ({ ...part, amount: exact.round(places) })),
  };
}

export interface Balance {
  /** The sum of the entries that were not refused. */
  standing: number;
  /** What an approver refused: the difference between what is earned and what stands. */
  refused: number;
}
/**
 * The difference entry that brings a balance to what is earned now; 0 when nothing changed, so
 * working out the same sale again never pays twice. What was refused is not asked for again by
 * itself, however the sale changes, unless the difference turns the other way.
 */
export function settle(
  earned: number,
  { standing, refused }: Balance,
  places: number,
): { amount: number; refused: number } {
  const difference = Ratio.of(earned).minus(standing);
  const sign = difference.compare(0);
  const amount = difference.round(places);
  return refused !== 0 && (sign === 0 || sign === Math.sign(refused))
    ? { amount: 0, refused: amount }
    : { amount, refused: 0 };
}

// ---- Approval

export interface Decision {
  round: number;
  step: number;
  /** The approver the plan names. Whoever stands in for them decides on this seat. */
  seat: string;
  actor: string;
  decision: "approve" | "reject" | "delegate";
  delegateTo: string | null;
}
export interface Seat {
  step: number;
  seat: string;
  /** Who has to decide: the approver or the person they handed it to. */
  holder: string;
  state: "open" | "waiting" | "approved" | "rejected" | "skipped";
}
export interface ApprovalView {
  status: "open" | "approved" | "rejected";
  seats: Seat[];
}

/**
 * Where an approval stands, worked out from the decisions alone. `people` are the members behind
 * each step; `stand` decides a step that has nobody left once the recipient is taken out.
 */
export function approvalView(
  approval: Approval,
  people: readonly (readonly string[])[],
  decisions: readonly Decision[],
  recipient: string | null,
  stand: readonly string[],
): ApprovalView {
  const barred = (user: string) => !approval.allowSelf && user === recipient;
  const steps = approval.steps.map((step, index) => {
    const own = [...new Set(people[index] ?? [])].filter((user) => !barred(user));
    const seated = own.length ? own : [...new Set(stand)].filter((user) => !barred(user));
    const seats = seated.map((seat): Seat => {
      let holder = seat;
      let state: Seat["state"] = "open";
      for (const one of decisions) {
        if (one.step !== index || one.seat !== seat) continue;
        if (one.decision === "delegate") holder = one.delegateTo ?? holder;
        else {
          holder = one.actor;
          state = one.decision === "approve" ? "approved" : "rejected";
        }
      }
      return { step: index, seat, holder, state };
    });
    const approved = seats.filter(({ state }) => state === "approved").length;
    // Somebody of the step who is gone from it since keeps their word.
    const done =
      step.mode === "all"
        ? seats.length > 0 && approved === seats.length
        : approved > 0 || decisions.some((one) => one.step === index && one.decision === "approve");
    return { seats, done };
  });
  const seats = steps.flatMap((step) => step.seats);
  if (decisions.some((one) => one.decision === "reject"))
    return { status: "rejected", seats: seats.map(closed) };
  const finished =
    steps.length > 0 &&
    (approval.method === "any" ? steps.some(({ done }) => done) : steps.every(({ done }) => done));
  if (finished) return { status: "approved", seats: seats.map(closed) };
  const next = steps.findIndex(({ done }) => !done);
  return {
    status: "open",
    seats: steps.flatMap(({ seats: own, done }, index) =>
      own.map((seat): Seat => {
        if (seat.state !== "open") return seat;
        if (done) return { ...seat, state: "skipped" };
        const later = approval.method === "all" && approval.order === "sequential" && index > next;
        return later ? { ...seat, state: "waiting" } : seat;
      }),
    ),
  };
}
const closed = (seat: Seat): Seat => (seat.state === "open" ? { ...seat, state: "skipped" } : seat);
