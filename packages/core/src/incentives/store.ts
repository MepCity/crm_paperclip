import { sql } from "drizzle-orm";
import { type Row, rowsOf } from "../approvals/shared";
import { CALENDAR_FISCAL_YEAR, type FiscalYearSettings, zonedDay } from "../format";
import type { Transaction } from "../tenancy/types";
import type { Decision, Earning } from "./calculate";
import type { CommissionState, EntryKind, EntryState, HistoryKind, PlanInput } from "./model";

/** Rows of the incentive tables. Every query names the organization and runs under its policy. */

export interface StoredPlan extends PlanInput {
  id: string;
  version: number;
  draft: boolean;
  endedOn: string | null;
  currency: string | null;
  places: number;
  updatedAt: string;
}
export interface SetEarning extends Earning {
  set: string;
  base: number;
  quantity: number;
}
export interface CommissionDetail {
  sets: SetEarning[];
  quota?: {
    /** Null: the person has no target in this period. */
    target: number | null;
    attained: number;
    measure: "amount" | "quantity";
    /** Counted records with their amount and number of units. */
    records: Record<string, [amount: number, units: number]>;
  };
}
export interface Commission {
  id: string;
  planId: string;
  recipientKind: string;
  recipientId: string;
  sourceKey: string;
  module: string;
  recordId: string | null;
  periodFrom: string | null;
  periodTo: string | null;
  eventDay: string;
  base: number;
  earned: number;
  refused: number;
  detail: CommissionDetail;
  state: CommissionState;
  round: number;
  firstApprovedOn: string | null;
}
/** A commission with what its entries add up to. */
export interface Balanced extends Commission {
  standing: number;
  pending: number;
  /** Pending entries that are no clawback. */
  pendingOther: number;
  entries: number;
  /** Whether it is in the database already. */
  stored: boolean;
}

const day = (value: unknown) => (value === null || value === undefined ? null : String(value));

export async function clockOf(tx: Transaction, orgId: string, now: Date) {
  const [row] = rowsOf(
    await tx.execute(sql`SELECT time_zone, fiscal_year FROM organizations WHERE id = ${orgId}`),
  );
  const timeZone = String(row?.time_zone ?? "UTC");
  return {
    timeZone,
    today: zonedDay(now, timeZone),
    fiscalYear: (row?.fiscal_year as FiscalYearSettings | null) ?? CALENDAR_FISCAL_YEAR,
  };
}

const planOf = (row: Row): StoredPlan => ({
  ...(row.config as Omit<PlanInput, "name" | "code" | "from" | "to">),
  id: String(row.id),
  name: String(row.name),
  code: String(row.code),
  from: String(row.first_day),
  to: String(row.last_day),
  version: Number(row.version),
  draft: row.activated_at === null,
  endedOn: day(row.end_day),
  currency: row.currency === null ? null : String(row.currency),
  places: Number(row.places ?? 2),
  updatedAt: String(row.changed),
});
export async function plansIn(tx: Transaction, orgId: string, id?: string): Promise<StoredPlan[]> {
  return rowsOf(
    await tx.execute(sql`SELECT *, from_day::text AS first_day, to_day::text AS last_day,
        ended_on::text AS end_day, updated_at::text AS changed
      FROM incentive_plans WHERE organization_id = ${orgId}
        ${id ? sql`AND id = ${id}::uuid` : sql``} ORDER BY created_at DESC, id DESC`),
  ).map(planOf);
}

/** One change of a plan's incentives at a time, whoever makes it: a person or any process. */
export const lockPlan = (tx: Transaction, planId: string) =>
  tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`incentives:${planId}`}, 0))`);

export async function commissionsIn(
  tx: Transaction,
  orgId: string,
  where: { planId: string } | { id: string },
): Promise<Balanced[]> {
  const rows = rowsOf(
    await tx.execute(sql`SELECT c.*, c.event_day::text AS event, c.period_from::text AS first_day,
        c.period_to::text AS last_day, c.first_approved_on::text AS approved_day,
        coalesce(e.standing, 0) AS standing, coalesce(e.pending, 0) AS pending,
        coalesce(e.pending_other, 0) AS pending_other, coalesce(e.entries, 0) AS entries
      FROM incentive_commissions c
      LEFT JOIN (SELECT commission_id, count(*) AS entries,
          sum(amount) FILTER (WHERE state <> 'rejected') AS standing,
          sum(amount) FILTER (WHERE state = 'pending') AS pending,
          count(*) FILTER (WHERE state = 'pending' AND kind <> 'clawback') AS pending_other
        FROM incentive_entries WHERE organization_id = ${orgId}
        ${"id" in where ? sql`AND commission_id = ${where.id}::uuid` : sql``}
        GROUP BY commission_id) e ON e.commission_id = c.id
      WHERE c.organization_id = ${orgId} AND ${
        "id" in where ? sql`c.id = ${where.id}::uuid` : sql`c.plan_id = ${where.planId}::uuid`
      }`),
  );
  return rows.map((row) => ({
    id: String(row.id),
    planId: String(row.plan_id),
    recipientKind: String(row.recipient_kind),
    recipientId: String(row.recipient_id),
    sourceKey: String(row.source_key),
    module: String(row.module),
    recordId: row.record_id === null ? null : String(row.record_id),
    periodFrom: day(row.first_day),
    periodTo: day(row.last_day),
    eventDay: String(row.event),
    base: Number(row.base),
    earned: Number(row.earned),
    refused: Number(row.refused),
    detail: row.detail as CommissionDetail,
    state: row.state as CommissionState,
    round: Number(row.round),
    firstApprovedOn: day(row.approved_day),
    standing: Number(row.standing),
    pending: Number(row.pending),
    pendingOther: Number(row.pending_other),
    entries: Number(row.entries),
    stored: true,
  }));
}

export async function decisionsIn(
  tx: Transaction,
  orgId: string,
  ids: readonly string[],
): Promise<(Decision & { commissionId: string; comment: string; at: string })[]> {
  if (!ids.length) return [];
  return rowsOf(
    await tx.execute(sql`SELECT *, created_at AS at FROM incentive_decisions
      WHERE organization_id = ${orgId} AND commission_id = ANY(${sql.param([...ids])}::uuid[])
      ORDER BY id`),
  ).map((row) => ({
    commissionId: String(row.commission_id),
    round: Number(row.round),
    step: Number(row.step),
    seat: String(row.seat),
    actor: String(row.actor),
    decision: row.decision as Decision["decision"],
    delegateTo: day(row.delegate_to),
    comment: String(row.comment),
    at: new Date(row.at as string).toISOString(),
  }));
}

export interface NewEntry {
  commission_id: string;
  number: number;
  kind: EntryKind;
  amount: number;
  base: number;
  earned: number;
  state: EntryState;
  payment_id: string | null;
}
export interface NewHistory {
  plan_id: string;
  commission_id?: string | null;
  payment_id?: string | null;
  kind: HistoryKind;
  actor?: string | null;
  data?: Record<string, unknown>;
}
const json = (value: unknown) => sql`${JSON.stringify(value)}::jsonb`;
const CHUNK = 1000;
async function inChunks<T>(rows: readonly T[], work: (part: readonly T[]) => Promise<unknown>) {
  for (let at = 0; at < rows.length; at += CHUNK) await work(rows.slice(at, at + CHUNK));
}

export const addHistory = (tx: Transaction, orgId: string, rows: readonly NewHistory[]) =>
  inChunks(rows, (part) =>
    tx.execute(sql`INSERT INTO incentive_history
        (organization_id, plan_id, commission_id, payment_id, kind, actor, data)
      SELECT ${orgId}::uuid, h.plan_id, h.commission_id, h.payment_id, h.kind, h.actor,
        coalesce(h.data, '{}'::jsonb)
      FROM jsonb_to_recordset(${json(part)}) AS h (plan_id uuid, commission_id uuid,
        payment_id uuid, kind text, actor uuid, data jsonb)`),
  );

export const saveCommissions = (tx: Transaction, orgId: string, rows: readonly Commission[]) =>
  inChunks(rows, (part) =>
    tx.execute(sql`INSERT INTO incentive_commissions (organization_id, id, plan_id, recipient_kind,
        recipient_id, source_key, module, record_id, period_from, period_to, event_day, base,
        earned, refused, detail, state, round, first_approved_on)
      SELECT ${orgId}::uuid, c.id, c."planId", c."recipientKind", c."recipientId", c."sourceKey",
        c.module, c."recordId", c."periodFrom", c."periodTo", c."eventDay", c.base, c.earned,
        c.refused, c.detail, c.state, c.round, c."firstApprovedOn"
      FROM jsonb_to_recordset(${json(part)}) AS c (id uuid, "planId" uuid, "recipientKind" text,
        "recipientId" text, "sourceKey" text, module text, "recordId" text, "periodFrom" date,
        "periodTo" date, "eventDay" date, base numeric, earned numeric, refused numeric,
        detail jsonb, state text, round integer, "firstApprovedOn" date)
      ON CONFLICT (organization_id, id) DO UPDATE SET base = excluded.base,
        earned = excluded.earned, refused = excluded.refused, detail = excluded.detail,
        state = excluded.state, round = excluded.round,
        first_approved_on = excluded.first_approved_on, updated_at = now()`),
  );

export const addPayments = (
  tx: Transaction,
  orgId: string,
  rows: readonly { id: string; commission_id: string; round: number; amount: number }[],
) =>
  inChunks(rows, (part) =>
    tx.execute(sql`INSERT INTO incentive_payments (organization_id, id, commission_id, round, amount)
      SELECT ${orgId}::uuid, p.id, p.commission_id, p.round, p.amount
      FROM jsonb_to_recordset(${json(part)})
        AS p (id uuid, commission_id uuid, round integer, amount numeric)`),
  );

export const addEntries = (tx: Transaction, orgId: string, rows: readonly NewEntry[]) =>
  inChunks(rows, (part) =>
    tx.execute(sql`INSERT INTO incentive_entries (organization_id, commission_id, number, kind,
        amount, base, earned, state, payment_id)
      SELECT ${orgId}::uuid, e.commission_id, e.number, e.kind, e.amount, e.base, e.earned,
        e.state, e.payment_id
      FROM jsonb_to_recordset(${json(part)}) AS e (commission_id uuid, number integer, kind text,
        amount numeric, base numeric, earned numeric, state text, payment_id uuid)`),
  );

/** Decides the pending entries of commissions. */
export const closeEntries = (
  tx: Transaction,
  orgId: string,
  rows: readonly { commission_id: string; state: EntryState; payment_id: string | null }[],
) =>
  inChunks(rows, (part) =>
    tx.execute(sql`UPDATE incentive_entries e SET state = d.state, payment_id = d.payment_id
      FROM jsonb_to_recordset(${json(part)}) AS d (commission_id uuid, state text, payment_id uuid)
      WHERE e.organization_id = ${orgId} AND e.commission_id = d.commission_id
        AND e.state = 'pending'`),
  );
