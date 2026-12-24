import { randomUUID } from "node:crypto";
import type { Transaction } from "../tenancy/types";
import { settle } from "./calculate";
import type { EntryKind } from "./model";
import { Ratio } from "./ratio";
import {
  addEntries,
  addHistory,
  addPayments,
  type Balanced,
  type CommissionDetail,
  closeEntries,
  type NewEntry,
  type NewHistory,
  type StoredPlan,
  saveCommissions,
} from "./store";

export interface Outcome {
  base: number;
  earned: number;
  detail: CommissionDetail;
  /** Why it is less or more than before. */
  kind: Exclude<EntryKind, "earning">;
  /** False while a quota runs and is not reached: the amount shows, and nothing is asked for. */
  due: boolean;
}

/**
 * Collects changes of the incentives of one plan and stores them in one go. An amount is never
 * rewritten: every change of a sale is an entry with the difference (ADR 0045).
 */
export class Ledger {
  private readonly saved = new Map<string, Balanced>();
  private readonly payments: {
    id: string;
    commission_id: string;
    round: number;
    amount: number;
  }[] = [];
  private readonly entries: NewEntry[] = [];
  private readonly closed: Parameters<typeof closeEntries>[2][number][] = [];
  private readonly history: NewHistory[] = [];
  /** Commissions that wait for an approval since this change. */
  readonly waiting: Balanced[] = [];

  constructor(
    private readonly plan: StoredPlan,
    private readonly today: string,
    private readonly actor: string | null = null,
  ) {}

  note(commission: Pick<Balanced, "id">, entry: Omit<NewHistory, "plan_id" | "commission_id">) {
    this.history.push({
      plan_id: this.plan.id,
      commission_id: commission.id,
      actor: this.actor,
      ...entry,
    });
  }

  /** Brings a commission to what its sale earns now. The same outcome again changes nothing. */
  post(commission: Balanced, outcome: Outcome): void {
    const { places } = this.plan;
    const { earned, base, detail } = outcome;
    const { amount, refused } =
      outcome.due || commission.entries > 0
        ? settle(earned, commission, places)
        : { amount: 0, refused: 0 };
    const same =
      amount === 0 &&
      refused === commission.refused &&
      earned === commission.earned &&
      base === commission.base &&
      sameDetail(detail, commission.detail);
    if (same && commission.stored) return;
    Object.assign(commission, { earned, base, detail, refused, stored: true });
    this.saved.set(commission.id, commission);
    if (amount === 0) {
      if (commission.state === "rejected" && refused === 0)
        commission.state = this.rest(commission);
      return;
    }
    commission.entries += 1;
    commission.round += 1;
    commission.standing = Ratio.of(commission.standing).plus(amount).round(places);
    commission.pending = Ratio.of(commission.pending).plus(amount).round(places);
    const kind: EntryKind =
      commission.entries === 1 ? "earning" : amount > 0 ? "adjustment" : outcome.kind;
    if (kind !== "clawback") commission.pendingOther += 1;
    this.entries.push({
      commission_id: commission.id,
      number: commission.entries,
      kind,
      amount,
      base,
      earned,
      state: "pending",
      payment_id: null,
    });
    this.note(commission, { kind, data: { amount, base, earned } });
    if (commission.pending === 0) {
      // Taken back before anybody decided: there is nothing left to approve or to pay.
      this.close(commission, "offset", null);
      commission.state = this.rest(commission);
      this.note(commission, { kind: "offset" });
    } else if (commission.pendingOther === 0 && !this.plan.adjustment.clawbackApproval) {
      this.approve(commission);
    } else {
      commission.state = "pending";
      this.waiting.push(commission);
    }
  }

  private rest(commission: Balanced) {
    return commission.firstApprovedOn ? ("approved" as const) : ("offset" as const);
  }
  private close(
    commission: Balanced,
    state: "approved" | "rejected" | "offset",
    payment: string | null,
  ) {
    this.closed.push({ commission_id: commission.id, state, payment_id: payment });
    commission.pending = 0;
    commission.pendingOther = 0;
  }

  /** Accepts what is pending and writes the payment that is owed for it. */
  approve(commission: Balanced): void {
    const id = randomUUID();
    const amount = commission.pending;
    this.payments.push({ id, commission_id: commission.id, round: commission.round, amount });
    this.close(commission, "approved", id);
    commission.state = "approved";
    commission.firstApprovedOn ??= this.today;
    this.saved.set(commission.id, commission);
    this.note(commission, { kind: "approved", data: { amount } });
    this.note(commission, { kind: "payment_created", payment_id: id, data: { amount } });
  }

  /** Refuses what is pending: it does not stand, and it is not asked for again by itself. */
  reject(commission: Balanced): void {
    const { places } = this.plan;
    const amount = commission.pending;
    commission.standing = Ratio.of(commission.standing).minus(amount).round(places);
    commission.refused = Ratio.of(commission.earned).minus(commission.standing).round(places);
    this.close(commission, "rejected", null);
    commission.state = "rejected";
    this.saved.set(commission.id, commission);
  }

  async store(tx: Transaction, orgId: string): Promise<void> {
    await saveCommissions(tx, orgId, [...this.saved.values()]);
    await addPayments(tx, orgId, this.payments);
    await addEntries(tx, orgId, this.entries);
    await closeEntries(tx, orgId, this.closed);
    await addHistory(tx, orgId, this.history);
  }
}

/** A commission that is not stored yet. */
export function newCommission(
  key: Pick<
    Balanced,
    "planId" | "recipientKind" | "recipientId" | "sourceKey" | "module" | "eventDay"
  > &
    Partial<Pick<Balanced, "recordId" | "periodFrom" | "periodTo">>,
): Balanced {
  return {
    recordId: null,
    periodFrom: null,
    periodTo: null,
    ...key,
    id: randomUUID(),
    base: 0,
    earned: 0,
    refused: 0,
    detail: { sets: [] },
    state: "collecting",
    round: 0,
    firstApprovedOn: null,
    standing: 0,
    pending: 0,
    pendingOther: 0,
    entries: 0,
    stored: false,
  };
}

/** The database keeps the keys of an object in an order of its own. */
const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([key, one]) => [key, sorted(one)]),
        )
      : value;
const sameDetail = (a: unknown, b: unknown) =>
  JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
