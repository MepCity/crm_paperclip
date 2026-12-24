import { type SQL, sql } from "drizzle-orm";
import { getAccessSnapshot } from "../access";
import { catalogueNameOf } from "../access/catalogue";
import { can, fieldAccess } from "../access/evaluate";
import { closedSetups } from "../access/team-setup";
import type { AccessSnapshot } from "../access/types";
import { adminPermitted } from "../access-gate";
import { iso, isUuid, pgCode, rowsOf } from "../approvals/shared";
import { expandPeople } from "../automation/people";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  isAppError,
  NotFoundError,
  parseInput,
  ValidationError,
} from "../errors";
import { recordLabel } from "../feeds/service";
import { type JobDefinition, JobExecutionError, type JobHandler, type JobQueue } from "../jobs";
import type { Criteria, FieldDefinition } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { readCurrencies } from "../records/fixture/currency-service";
import { fixtureSchemaCoordinator } from "../records/fixture/metadata-projection";
import { recordStoreOf } from "../records/fixture/people";
import { validateCriteria } from "../records/fixture/query";
import { isMadeModule } from "../records/made-modules";
import type { RecordWriteObserver } from "../records/write-observer";
import {
  afterOrgTransaction,
  listMemberIds,
  systemOrgContext,
  userNameMap,
  withOrg,
} from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { type Approvers, approversOf, notifyHolders, viewOf } from "./approvers";
import type { Seat } from "./calculate";
import { followPlan, planFields, systemRecords, USER } from "./follow";
import { Ledger } from "./ledger";
import {
  type CommissionState,
  type EntryKind,
  type EntryState,
  type HistoryKind,
  INCENTIVE_LIMITS,
  ITEM_FIELDS,
  isEarnerField,
  type PaymentState,
  type PlanInput,
  type PlanState,
  type PlanStep,
  planInputSchema,
  planProblems,
  planState,
} from "./model";
import {
  addHistory,
  type Balanced,
  type CommissionDetail,
  clockOf,
  commissionsIn,
  decisionsIn,
  lockPlan,
  plansIn,
  type StoredPlan,
} from "./store";

export const INCENTIVE_JOB_KIND = "incentive_follow";
export const incentiveJobDefinitions: readonly JobDefinition[] = [
  // `slotRef` is the moment of the run: one job for every write of the seconds before it.
  { kind: INCENTIVE_JOB_KIND, version: 1, referenceKeys: ["slotRef"], retrySafe: true },
];
const SLOT_MS = 3_000;
/** How long a process may go on without knowing of a plan that another one activated. */
const WATCH_MS = 30_000;
const PAGE = 50;
const MOST_APPROVALS = 200;
const HISTORY = 200;

export interface Named {
  id: string;
  name: string;
}
export interface PlanLine {
  id: string;
  name: string;
  code: string;
  state: PlanState;
  type: PlanInput["type"];
  basis: PlanInput["basis"];
  module: string;
  from: string;
  to: string;
  recipients: number;
  /** Its module or a field of it is gone; nothing is worked out until it is back. */
  broken: boolean;
}
export interface PlanView extends PlanInput {
  id: string;
  version: number;
  state: PlanState;
}
export interface PlanModule {
  module: string;
  fields: FieldDefinition[];
}
export interface PlanChoices {
  modules: PlanModule[];
  users: Named[];
  roles: Named[];
  groups: Named[];
  products: Named[];
  currency: string;
  today: string;
}
export interface CommissionLine {
  id: string;
  plan: { id: string; name: string; code: string };
  recipient: Named;
  module: string;
  record: { id: string; name: string | null } | null;
  period: { from: string; to: string } | null;
  eventDay: string;
  /** Null when the viewer may not see the amounts of the sale. */
  base: number | null;
  earned: number;
  pending: number;
  approved: number;
  paid: number;
  state: CommissionState;
  round: number;
  /** Whether the viewer has to decide now. */
  decide: boolean;
}
export interface CommissionView extends CommissionLine {
  detail: CommissionDetail | null;
  /** Whether the values of the slices are percentages, by set. */
  percent: boolean[];
  entries: {
    id: string;
    kind: EntryKind;
    amount: number;
    base: number | null;
    earned: number;
    state: EntryState;
    at: string;
  }[];
  /** Steps of the approval that runs or ran last. */
  seats: (Seat & { seatName: string; holderName: string })[];
  payments: PaymentLine[];
  history: HistoryLine[];
  resubmit: boolean;
  people: Named[];
}
export interface PaymentLine {
  id: string;
  commissionId: string;
  plan: { id: string; name: string; code: string };
  recipient: Named;
  amount: number;
  state: PaymentState;
  paidOn: string | null;
  note: string;
  at: string;
}
export interface HistoryLine {
  id: string;
  kind: HistoryKind;
  actor: string | null;
  at: string;
  data: Record<string, unknown>;
}
export interface Sums {
  earned: number;
  pending: number;
  approved: number;
  paid: number;
  open: number;
}
export interface Summary extends Sums {
  byPerson: (Sums & Named)[];
  byPlan: (Sums & Named)[];
  /** By month of the sale, the oldest first. */
  trend: (Sums & { month: string })[];
}
export interface IncentiveHome {
  manages: boolean;
  /** Whether the viewer sees incentives of others. */
  team: boolean;
  approvals: number;
  currency: string;
  today: string;
  userId: string;
}
export interface CommissionFilter {
  who: "me" | "team";
  planId?: string | undefined;
  person?: string | undefined;
  state?: CommissionState | undefined;
  from?: string | undefined;
  to?: string | undefined;
  page?: number | undefined;
  /** Every row, for a file. */
  all?: boolean | undefined;
}

const denied = () => new ForbiddenError(undefined, "permission_denied");
const requireId = (id: string) => {
  if (!isUuid(id)) throw new NotFoundError();
  return id;
};
const problem = (path: string, code: string) => new ValidationError({ [path]: [code] });
const changedMeanwhile = () =>
  new ConflictError(
    errorText("incentiveChanged", "The incentive has changed in the meantime. Look at it again."),
  );
const isDay = (value: string | undefined): value is string =>
  value !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(value);

/** The day stays readable when a plan is compared with what is stored. */
const configOf = ({ name: _n, code: _c, from: _f, to: _t, ...config }: PlanInput) => config;
const inputOf = (plan: StoredPlan): PlanInput => ({
  name: plan.name,
  code: plan.code,
  description: plan.description,
  type: plan.type,
  basis: plan.basis,
  event: plan.event,
  adjustment: plan.adjustment,
  quota: plan.quota,
  sets: plan.sets,
  recipients: plan.recipients,
  approval: plan.approval,
  from: plan.from,
  to: plan.to,
});
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, one) =>
    one && typeof one === "object" && !Array.isArray(one)
      ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1)))
      : one,
  );

const STANDARD_MODULES = [
  "Leads",
  "Deals",
  "Quotes",
  "Sales_Orders",
  "Purchase_Orders",
  "Invoices",
  "Vendors",
];

export interface IncentiveDeps {
  jobQueue?: JobQueue;
  now?: () => Date;
}

/** Plans, incentives, their approval and their payments (ADR 0045). */
export class Incentives {
  private readonly now: () => Date;
  /** The last run that is on the queue, by organization, so that a burst asks only once. */
  private readonly awaited = new Map<string, number>();
  private readonly watched = new Map<string, { until: number; modules: Set<string> }>();

  constructor(private readonly deps: IncentiveDeps = {}) {
    this.now = deps.now ?? (() => new Date());
  }

  // ---- Following the records

  /**
   * Hears of every write and only asks for a run, a few seconds later and once for all writes
   * until then: a save or an import never waits for a calculation.
   */
  observer(ctx: Pick<OrgContext, "orgId">): RecordWriteObserver {
    const heard = async (module: string) => {
      if ((await this.modulesOf(ctx.orgId)).has(module)) await this.wake(ctx.orgId);
    };
    return {
      complete: true,
      assertEditable: async () => {},
      afterWrite: ({ module }) => heard(module),
      afterDelete: ({ module }) => heard(module),
    };
  }

  private async modulesOf(orgId: string): Promise<Set<string>> {
    const known = this.watched.get(orgId);
    if (known && known.until > Date.now()) return known.modules;
    const rows = await withOrg(systemOrgContext(orgId), async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT DISTINCT config->'event'->>'module' AS module
          FROM incentive_plans WHERE organization_id = ${orgId} AND activated_at IS NOT NULL`),
      ),
    );
    const modules = new Set(rows.map((row) => String(row.module)));
    this.watched.set(orgId, { until: Date.now() + WATCH_MS, modules });
    return modules;
  }

  private async wake(orgId: string): Promise<void> {
    const { jobQueue } = this.deps;
    if (!jobQueue) return;
    const ask = async () => {
      const slot = (Math.floor(Date.now() / SLOT_MS) + 1) * SLOT_MS;
      if (this.awaited.get(orgId) === slot) return;
      try {
        await jobQueue.enqueue(
          { organizationId: orgId },
          {
            kind: INCENTIVE_JOB_KIND,
            payloadVersion: 1,
            payload: { slotRef: String(slot) },
            idempotencyKey: `incentives-${slot}`,
            runAt: slot,
          },
        );
        this.awaited.set(orgId, slot);
      } catch (error) {
        console.error("Incentives wait for the next pass", error);
      }
    };
    const later = afterOrgTransaction();
    if (later) later(ask);
    else await ask();
  }

  handler(): JobHandler {
    return {
      kind: INCENTIVE_JOB_KIND,
      version: 1,
      isCurrent: async () => true,
      run: async (context) => {
        await context.checkpoint();
        try {
          await this.follow(context.organizationId);
        } catch (error) {
          console.error("Incentives could not be worked out", error);
          throw new JobExecutionError({ code: "transient", retryable: true }, error);
        }
      },
    };
  }

  /** Brings all plans of an organization up to date. Safe to repeat and to run twice at a time. */
  async follow(orgId: string): Promise<void> {
    const ctx = systemOrgContext(orgId);
    const plans = (await withOrg(ctx, (tx) => plansIn(tx, orgId))).filter((plan) => !plan.draft);
    const failures: unknown[] = [];
    for (const plan of plans)
      await followPlan(ctx, plan.id, this.now()).catch((error: unknown) => failures.push(error));
    if (failures.length) throw new AggregateError(failures, "Incentives were not worked out.");
  }

  // ---- Who sees what

  private manages(ctx: OrgContext): Promise<boolean> {
    return adminPermitted(ctx, "manageIncentives", getAccessSnapshot);
  }
  private async requireManager(ctx: OrgContext): Promise<void> {
    if (!(await this.manages(ctx))) throw denied();
  }
  /** The people whose incentives the viewer sees; null stands for everybody. */
  private async visible(ctx: OrgContext): Promise<string[] | null> {
    if (await this.manages(ctx)) return null;
    const access = await getAccessSnapshot(ctx);
    return [ctx.userId, ...access.subordinateUserIds];
  }

  /** Whether the area has anything for the viewer; decides the entry of the menu. */
  async opens(ctx: OrgContext): Promise<boolean> {
    if (await this.manages(ctx)) return true;
    return withOrg(ctx, async (tx) => {
      const plans = (await plansIn(tx, ctx.orgId)).filter((plan) => !plan.draft);
      if (!plans.length) return false;
      const { subordinateUserIds } = await getAccessSnapshot(ctx);
      const own = [ctx.userId, ...subordinateUserIds];
      const [found] = rowsOf(
        await tx.execute(sql`SELECT 1 FROM incentive_commissions
          WHERE organization_id = ${ctx.orgId} AND recipient_kind = ${USER}
            AND recipient_id = ANY(${sql.param(own)}::text[]) LIMIT 1`),
      );
      if (found) return true;
      const [handed] = rowsOf(
        await tx.execute(sql`SELECT 1 FROM incentive_decisions WHERE organization_id = ${ctx.orgId}
          AND (delegate_to = ${ctx.userId}::uuid OR actor = ${ctx.userId}::uuid) LIMIT 1`),
      );
      if (handed) return true;
      for (const plan of plans) {
        const earners = await expandPeople(tx, ctx.orgId, plan.recipients);
        if (earners.some((id) => own.includes(id))) return true;
        const approvers = await expandPeople(tx, ctx.orgId, plan.approval.steps);
        if (approvers.includes(ctx.userId)) return true;
      }
      return false;
    });
  }

  async home(ctx: OrgContext): Promise<IncentiveHome> {
    const [manages, access, currency, waiting, clock] = await Promise.all([
      this.manages(ctx),
      getAccessSnapshot(ctx),
      systemRecords(ctx).getHomeCurrency(),
      this.waitingFor(ctx),
      withOrg(ctx, (tx) => clockOf(tx, ctx.orgId, this.now())),
    ]);
    return {
      manages,
      team: manages || access.subordinateUserIds.size > 0,
      approvals: waiting.length,
      currency: currency.isoCode,
      today: clock.today,
      userId: ctx.userId,
    };
  }

  // ---- Incentives

  private async names(ctx: OrgContext) {
    const names = await userNameMap(ctx);
    return (id: string) => names.get(id) ?? "";
  }

  /** Names of sales as the viewer may see them now, and whether they may see their amounts. */
  private async sight(ctx: OrgContext, refs: readonly { module: string; id: string }[]) {
    const access = await getAccessSnapshot(ctx);
    const members = () => listMemberIds(ctx.orgId);
    const records = createFixtureRecordService(ctx, {
      schema: fixtureSchemaCoordinator(),
      access: async () => access,
      listMemberIds: members,
    });
    const names = new Map<string, string | null>();
    for (const module of new Set(refs.map((ref) => ref.module)))
      try {
        const ids = new Set(refs.filter((ref) => ref.module === module).map(({ id }) => id));
        for (const record of await records.scan(module, { ids }))
          if (record)
            names.set(
              `${module}:${record.id}`,
              recordLabel(record) ?? (record.fields.Name as string | null) ?? null,
            );
      } catch (error) {
        // No access to the module, or it is gone: its records show without a name.
        if (!isAppError(error)) throw error;
      }
    return { access, names };
  }
  private seesAmounts(access: AccessSnapshot, plan: StoredPlan | undefined): boolean {
    if (!plan) return false;
    const module = catalogueNameOf(plan.event.module);
    const field = plan.basis === "items" ? plan.event.itemsField : plan.event.amountField;
    return (
      can(access, module, "view") && (!field || fieldAccess(access, module, field) !== "hidden")
    );
  }

  private where(ctx: OrgContext, visible: readonly string[] | null, filter: CommissionFilter): SQL {
    const people =
      filter.who === "me"
        ? [ctx.userId]
        : filter.person
          ? [filter.person].filter((id) => !visible || visible.includes(id))
          : visible;
    return sql`c.organization_id = ${ctx.orgId}
      ${people ? sql`AND c.recipient_kind = ${USER} AND c.recipient_id = ANY(${sql.param([...people])}::text[])` : sql``}
      ${filter.planId ? sql`AND c.plan_id = ${requireId(filter.planId)}::uuid` : sql``}
      ${filter.state ? sql`AND c.state = ${filter.state}` : sql``}
      ${isDay(filter.from) ? sql`AND c.event_day >= ${filter.from}::date` : sql``}
      ${isDay(filter.to) ? sql`AND c.event_day <= ${filter.to}::date` : sql``}`;
  }

  async commissions(
    ctx: OrgContext,
    filter: CommissionFilter,
  ): Promise<{ rows: CommissionLine[]; count: number }> {
    const visible = await this.visible(ctx);
    const where = this.where(ctx, visible, filter);
    const page = Math.max(1, Math.trunc(filter.page ?? 1));
    const { ids, count } = await withOrg(ctx, async (tx) => {
      const found = rowsOf(
        await tx.execute(sql`SELECT c.id, count(*) OVER () AS total FROM incentive_commissions c
          WHERE ${where} ORDER BY c.event_day DESC, c.id DESC
          ${filter.all ? sql`` : sql`LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`}`),
      );
      return {
        ids: found.map((row) => String(row.id)),
        count: Number(found[0]?.total ?? 0),
      };
    });
    const waiting = new Set((await this.waitingFor(ctx)).map(({ id }) => id));
    return { rows: await this.lines(ctx, ids, waiting), count };
  }

  /** The rows of commissions, in the order asked for. Whoever calls has checked the right. */
  private async lines(
    ctx: OrgContext,
    ids: readonly string[],
    waiting: ReadonlySet<string>,
  ): Promise<CommissionLine[]> {
    if (!ids.length) return [];
    const { rows, plans } = await withOrg(ctx, async (tx) => ({
      rows: rowsOf(
        await tx.execute(sql`SELECT c.id, c.plan_id, c.recipient_id, c.module, c.record_id,
            c.period_from::text AS first_day, c.period_to::text AS last_day,
            c.event_day::text AS event, c.base, c.earned, c.state, c.round,
            coalesce(e.pending, 0) AS pending, coalesce(e.approved, 0) AS approved,
            coalesce(p.paid, 0) AS paid
          FROM incentive_commissions c
          LEFT JOIN LATERAL (SELECT sum(amount) FILTER (WHERE state = 'pending') AS pending,
              sum(amount) FILTER (WHERE state = 'approved') AS approved
            FROM incentive_entries WHERE organization_id = c.organization_id
              AND commission_id = c.id) e ON true
          LEFT JOIN LATERAL (SELECT sum(amount) AS paid FROM incentive_payments
            WHERE organization_id = c.organization_id AND commission_id = c.id
              AND state = 'paid') p ON true
          WHERE c.organization_id = ${ctx.orgId} AND c.id = ANY(${sql.param([...ids])}::uuid[])`),
      ),
      plans: new Map((await plansIn(tx, ctx.orgId)).map((plan) => [plan.id, plan])),
    }));
    const nameOf = await this.names(ctx);
    const { access, names } = await this.sight(
      ctx,
      rows.flatMap((row) =>
        row.record_id ? [{ module: String(row.module), id: String(row.record_id) }] : [],
      ),
    );
    const byId = new Map(
      rows.map((row): [string, CommissionLine] => {
        const plan = plans.get(String(row.plan_id));
        const id = String(row.id);
        const [module, recordId] = [String(row.module), row.record_id as string | null];
        return [
          id,
          {
            id,
            plan: { id: String(row.plan_id), name: plan?.name ?? "", code: plan?.code ?? "" },
            recipient: { id: String(row.recipient_id), name: nameOf(String(row.recipient_id)) },
            module,
            record: recordId
              ? { id: recordId, name: names.get(`${module}:${recordId}`) ?? null }
              : null,
            period: row.first_day
              ? { from: String(row.first_day), to: String(row.last_day) }
              : null,
            eventDay: String(row.event),
            base: this.seesAmounts(access, plan) ? Number(row.base) : null,
            earned: Number(row.earned),
            pending: Number(row.pending),
            approved: Number(row.approved),
            paid: Number(row.paid),
            state: row.state as CommissionState,
            round: Number(row.round),
            decide: waiting.has(id),
          },
        ];
      }),
    );
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  async summary(ctx: OrgContext, filter: CommissionFilter): Promise<Summary> {
    const where = this.where(ctx, await this.visible(ctx), filter);
    const { groups, plans } = await withOrg(ctx, async (tx) => ({
      groups: rowsOf(
        await tx.execute(sql`WITH sums AS (
            SELECT c.recipient_id, c.plan_id, to_char(c.event_day, 'YYYY-MM') AS month,
              coalesce(e.pending, 0) AS pending, coalesce(e.approved, 0) AS approved,
              coalesce(p.paid, 0) AS paid, coalesce(p.open, 0) AS open
            FROM incentive_commissions c
            LEFT JOIN (SELECT commission_id, sum(amount) FILTER (WHERE state = 'pending') AS pending,
                sum(amount) FILTER (WHERE state = 'approved') AS approved
              FROM incentive_entries WHERE organization_id = ${ctx.orgId}
              GROUP BY commission_id) e ON e.commission_id = c.id
            LEFT JOIN (SELECT commission_id, sum(amount) FILTER (WHERE state = 'paid') AS paid,
                sum(amount) FILTER (WHERE state = 'open') AS open
              FROM incentive_payments WHERE organization_id = ${ctx.orgId}
              GROUP BY commission_id) p ON p.commission_id = c.id
            WHERE ${where})
          SELECT recipient_id, plan_id, month, grouping(recipient_id, plan_id, month) AS level,
            sum(pending) AS pending, sum(approved) AS approved, sum(paid) AS paid,
            sum(open) AS open
          FROM sums GROUP BY GROUPING SETS ((recipient_id), (plan_id), (month), ())`),
      ),
      plans: new Map((await plansIn(tx, ctx.orgId)).map((plan) => [plan.id, plan.name])),
    }));
    const nameOf = await this.names(ctx);
    // Added up by the database, which works with exact decimals.
    const sums = (row: Record<string, unknown> | undefined): Sums => {
      const [pending, approved] = [Number(row?.pending ?? 0), Number(row?.approved ?? 0)];
      return {
        pending,
        approved,
        earned: Number((pending + approved).toFixed(6)),
        paid: Number(row?.paid ?? 0),
        open: Number(row?.open ?? 0),
      };
    };
    const of = (level: number) => groups.filter((row) => Number(row.level) === level);
    const byName = (a: { earned: number; name: string }, b: { earned: number; name: string }) =>
      b.earned - a.earned || a.name.localeCompare(b.name, "tr");
    return {
      ...sums(of(7)[0]),
      byPerson: of(3)
        .map((row) => ({
          id: String(row.recipient_id),
          name: nameOf(String(row.recipient_id)),
          ...sums(row),
        }))
        .sort(byName),
      byPlan: of(5)
        .map((row) => ({
          id: String(row.plan_id),
          name: plans.get(String(row.plan_id)) ?? "",
          ...sums(row),
        }))
        .sort(byName),
      trend: of(6)
        .map((row) => ({ month: String(row.month), ...sums(row) }))
        .sort((a, b) => (a.month < b.month ? -1 : 1)),
    };
  }

  /** One incentive with how it came to be, for whoever may see it or has to decide on it. */
  async commission(ctx: OrgContext, id: string): Promise<CommissionView> {
    requireId(id);
    const visible = await this.visible(ctx);
    const found = await withOrg(ctx, async (tx) => {
      const [commission] = await commissionsIn(tx, ctx.orgId, { id });
      if (!commission) throw new NotFoundError();
      const [plan] = await plansIn(tx, ctx.orgId, commission.planId);
      if (!plan) throw new NotFoundError();
      const decisions = await decisionsIn(tx, ctx.orgId, [id]);
      const { seats, status } = viewOf(
        plan,
        await approversOf(tx, ctx.orgId, plan),
        commission,
        decisions,
      );
      const involved =
        seats.some(({ holder, state }) => holder === ctx.userId && state !== "waiting") ||
        decisions.some(({ actor }) => actor === ctx.userId);
      if (
        visible !== null &&
        !visible.includes(commission.recipientId) &&
        !(involved && commission.round > 0)
      )
        throw new NotFoundError();
      const entries = rowsOf(
        await tx.execute(sql`SELECT * FROM incentive_entries
          WHERE organization_id = ${ctx.orgId} AND commission_id = ${id}::uuid ORDER BY number`),
      );
      const history = rowsOf(
        await tx.execute(sql`SELECT * FROM incentive_history WHERE organization_id = ${ctx.orgId}
          AND commission_id = ${id}::uuid ORDER BY id DESC LIMIT ${HISTORY}`),
      );
      return { commission, plan, seats, status, entries, history };
    });
    const { commission, plan, seats, entries, history } = found;
    const running = commission.state === "pending" && found.status === "open";
    const mine =
      running && seats.some(({ holder, state }) => holder === ctx.userId && state === "open");
    const [line] = await this.lines(ctx, [id], new Set(mine ? [id] : []));
    if (!line) throw new NotFoundError();
    const nameOf = await this.names(ctx);
    const members = new Set(await listMemberIds(ctx.orgId));
    return {
      ...line,
      detail: line.base === null ? null : visibleDetail(commission.detail),
      percent: commission.detail.sets.map(
        ({ set }) => plan.sets.find(({ name }) => name === set)?.structure.value === "percent",
      ),
      entries: entries.map((row) => ({
        id: String(row.id),
        kind: row.kind as EntryKind,
        amount: Number(row.amount),
        base: line.base === null ? null : Number(row.base),
        earned: Number(row.earned),
        state: row.state as EntryState,
        at: iso(row.created_at),
      })),
      seats: (["pending", "approved", "rejected"].includes(commission.state) ? seats : []).map(
        (seat) => ({ ...seat, seatName: nameOf(seat.seat), holderName: nameOf(seat.holder) }),
      ),
      payments: await this.paymentRows(ctx, sql`AND p.commission_id = ${id}::uuid`),
      history: history.map((row) => {
        const data = { ...(row.data as Record<string, unknown>) };
        if (line.base === null) delete data.base;
        if (typeof data.to === "string") data.to = nameOf(data.to);
        if (typeof data.seat === "string") data.seat = nameOf(data.seat);
        return {
          id: String(row.id),
          kind: row.kind as HistoryKind,
          actor: row.actor ? nameOf(String(row.actor)) : null,
          at: iso(row.created_at),
          data,
        };
      }),
      resubmit: commission.state === "rejected" && visible === null,
      people: mine
        ? [...members]
            .filter(
              (user) =>
                user !== ctx.userId && (plan.approval.allowSelf || user !== commission.recipientId),
            )
            .map((user) => ({ id: user, name: nameOf(user) }))
            .sort((a, b) => a.name.localeCompare(b.name, "tr"))
        : [],
    };
  }

  // ---- Approval

  /** Incentives that wait for a decision of the signed-in person, the oldest first. */
  private async waitingFor(ctx: OrgContext): Promise<{ id: string }[]> {
    return withOrg(ctx, async (tx) => {
      const rows = rowsOf(
        await tx.execute(sql`SELECT id, plan_id, recipient_kind, recipient_id, round
          FROM incentive_commissions WHERE organization_id = ${ctx.orgId} AND state = 'pending'
          ORDER BY updated_at, id`),
      );
      if (!rows.length) return [];
      const plans = new Map((await plansIn(tx, ctx.orgId)).map((plan) => [plan.id, plan]));
      const approvers = new Map<string, Approvers>();
      const [handed] = rowsOf(
        await tx.execute(sql`SELECT coalesce(array_agg(DISTINCT commission_id::text), '{}') AS ids
          FROM incentive_decisions WHERE organization_id = ${ctx.orgId}
            AND delegate_to = ${ctx.userId}::uuid`),
      );
      const delegated = new Set((handed?.ids ?? []) as string[]);
      const possible = [];
      for (const row of rows) {
        const plan = plans.get(String(row.plan_id));
        if (!plan) continue;
        const own = approvers.get(plan.id) ?? (await approversOf(tx, ctx.orgId, plan));
        approvers.set(plan.id, own);
        const commission = {
          id: String(row.id),
          recipientKind: String(row.recipient_kind),
          recipientId: String(row.recipient_id),
          round: Number(row.round),
        };
        const named = viewOf(plan, own, commission, []).seats.some(
          ({ seat }) => seat === ctx.userId,
        );
        if (named || delegated.has(commission.id)) possible.push({ commission, plan, own });
      }
      const decisions = await decisionsIn(
        tx,
        ctx.orgId,
        possible.map(({ commission }) => commission.id),
      );
      const byCommission = new Map<string, typeof decisions>();
      for (const one of decisions)
        byCommission.set(one.commissionId, [...(byCommission.get(one.commissionId) ?? []), one]);
      return possible
        .filter(({ commission, plan, own }) =>
          viewOf(plan, own, commission, byCommission.get(commission.id) ?? []).seats.some(
            ({ holder, state }) => holder === ctx.userId && state === "open",
          ),
        )
        .map(({ commission }) => ({ id: commission.id }));
    });
  }

  async approvals(ctx: OrgContext): Promise<{ rows: CommissionLine[]; count: number }> {
    const waiting = await this.waitingFor(ctx);
    const ids = waiting.map(({ id }) => id);
    return {
      rows: await this.lines(ctx, ids.slice(0, MOST_APPROVALS), new Set(ids)),
      count: ids.length,
    };
  }

  /** One change of a commission under the lock of its plan. */
  private async change<T>(
    ctx: OrgContext,
    id: string,
    work: (tx: Transaction, plan: StoredPlan, commission: Balanced, ledger: Ledger) => Promise<T>,
  ): Promise<T> {
    requireId(id);
    return withOrg(ctx, async (tx) => {
      const [row] = rowsOf(
        await tx.execute(sql`SELECT plan_id FROM incentive_commissions
          WHERE organization_id = ${ctx.orgId} AND id = ${id}::uuid`),
      );
      if (!row) throw new NotFoundError();
      await lockPlan(tx, String(row.plan_id));
      const [plan] = await plansIn(tx, ctx.orgId, String(row.plan_id));
      const [commission] = await commissionsIn(tx, ctx.orgId, { id });
      if (!plan || !commission) throw new NotFoundError();
      const { today } = await clockOf(tx, ctx.orgId, this.now());
      return work(tx, plan, commission, new Ledger(plan, today, ctx.userId));
    });
  }

  /**
   * Approves, refuses or hands on. `round` is the one the person looked at: an amount that changed
   * since asks for a new look.
   */
  async decide(
    ctx: OrgContext,
    id: string,
    input: {
      round: number;
      decision: "approve" | "reject" | "delegate";
      comment?: string;
      delegateTo?: string;
    },
  ): Promise<void> {
    const comment = (input.comment ?? "").trim().slice(0, 1000);
    await this.change(ctx, id, async (tx, plan, commission, ledger) => {
      const approvers = await approversOf(tx, ctx.orgId, plan);
      const decisions = await decisionsIn(tx, ctx.orgId, [id]);
      const before = viewOf(plan, approvers, commission, decisions);
      const known = before.seats.some(({ holder }) => holder === ctx.userId);
      if (!known) throw denied();
      if (commission.state !== "pending" || commission.round !== input.round)
        throw changedMeanwhile();
      const own = before.seats.filter(
        ({ holder, state }) => holder === ctx.userId && state === "open",
      );
      if (!own.length) throw changedMeanwhile();
      const barred = (user: string) =>
        !plan.approval.allowSelf &&
        commission.recipientKind === USER &&
        user === commission.recipientId;
      if (barred(ctx.userId)) throw denied();
      const to = input.decision === "delegate" ? (input.delegateTo ?? "") : null;
      if (to !== null) {
        if (!isUuid(to) || to === ctx.userId || !(await listMemberIds(ctx.orgId)).includes(to))
          throw problem("delegateTo", "required");
        if (barred(to)) throw problem("delegateTo", "own_incentive");
      }
      for (const { step, seat } of own)
        await tx.execute(sql`INSERT INTO incentive_decisions
            (organization_id, commission_id, round, step, seat, actor, decision, delegate_to, comment)
          VALUES (${ctx.orgId}, ${id}, ${commission.round}, ${step}, ${seat}, ${ctx.userId},
            ${input.decision}, ${to}, ${comment})`);
      ledger.note(commission, {
        kind: input.decision,
        data: {
          amount: commission.pending,
          ...(comment ? { comment } : {}),
          ...(to ? { to } : {}),
        },
      });
      const after = viewOf(plan, approvers, commission, await decisionsIn(tx, ctx.orgId, [id]));
      if (after.status === "approved") ledger.approve(commission);
      if (after.status === "rejected") ledger.reject(commission);
      await ledger.store(tx, ctx.orgId);
      if (after.status !== "open") return;
      const open = (seats: readonly Seat[]) =>
        new Set(seats.flatMap(({ holder, state }) => (state === "open" ? [holder] : [])));
      const had = open(before.seats);
      await notifyHolders(
        tx,
        ctx.orgId,
        plan.id,
        new Map([...open(after.seats)].filter((user) => !had.has(user)).map((user) => [user, 1])),
        ctx.userId,
      );
    });
  }

  /** Asks again for what was refused, from the first step of the approval. */
  async resubmit(ctx: OrgContext, id: string): Promise<void> {
    await this.requireManager(ctx);
    await this.change(ctx, id, async (tx, plan, commission, ledger) => {
      if (commission.state !== "rejected") throw changedMeanwhile();
      ledger.note(commission, { kind: "resubmitted" });
      const { base, earned, detail } = commission;
      commission.refused = 0;
      ledger.post(commission, {
        base,
        earned,
        detail,
        kind: earned < commission.standing ? "clawback" : "adjustment",
        due: true,
      });
      await ledger.store(tx, ctx.orgId);
      const approvers = await approversOf(tx, ctx.orgId, plan);
      for (const waiting of ledger.waiting)
        await notifyHolders(
          tx,
          ctx.orgId,
          plan.id,
          new Map(
            viewOf(plan, approvers, waiting, []).seats.flatMap(({ state, holder }) =>
              state === "open" ? [[holder, 1] as const] : [],
            ),
          ),
          ctx.userId,
        );
    });
  }

  // ---- Payments

  private async paymentRows(ctx: OrgContext, filter: SQL): Promise<PaymentLine[]> {
    const nameOf = await this.names(ctx);
    return withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT p.id, p.commission_id, p.amount, p.state,
            p.paid_on::text AS paid_day, p.note, p.created_at, c.recipient_id, n.id AS plan_id,
            n.name, n.code
          FROM incentive_payments p
          JOIN incentive_commissions c ON c.organization_id = p.organization_id
            AND c.id = p.commission_id
          JOIN incentive_plans n ON n.organization_id = c.organization_id AND n.id = c.plan_id
          WHERE p.organization_id = ${ctx.orgId} ${filter} ORDER BY p.created_at DESC, p.id DESC`),
      ).map((row) => ({
        id: String(row.id),
        commissionId: String(row.commission_id),
        plan: { id: String(row.plan_id), name: String(row.name), code: String(row.code) },
        recipient: { id: String(row.recipient_id), name: nameOf(String(row.recipient_id)) },
        amount: Number(row.amount),
        state: row.state as PaymentState,
        paidOn: row.paid_day === null ? null : String(row.paid_day),
        note: String(row.note),
        at: iso(row.created_at),
      })),
    );
  }

  /** The newest payments of the people the viewer sees. */
  async payments(ctx: OrgContext, state?: PaymentState): Promise<PaymentLine[]> {
    const visible = await this.visible(ctx);
    return (
      await this.paymentRows(
        ctx,
        sql`${visible ? sql`AND c.recipient_kind = ${USER} AND c.recipient_id = ANY(${sql.param(visible)}::text[])` : sql``}
          ${state ? sql`AND p.state = ${state}` : sql``}`,
      )
    ).slice(0, 1000);
  }

  /** Notes payments as made or as open again. No money moves (ADR 0045). */
  async setPaid(
    ctx: OrgContext,
    ids: readonly string[],
    input: { paid: boolean; paidOn?: string; note?: string },
  ): Promise<void> {
    await this.requireManager(ctx);
    for (const id of ids) requireId(id);
    if (!ids.length || ids.length > 1000) throw problem("payments", "required");
    const note = (input.note ?? "").trim().slice(0, 500);
    await withOrg(ctx, async (tx) => {
      const { today } = await clockOf(tx, ctx.orgId, this.now());
      const paidOn = input.paidOn ?? today;
      if (input.paid && (!isDay(paidOn) || paidOn > today)) throw problem("paidOn", "past_day");
      const rows = rowsOf(
        await tx.execute(sql`SELECT p.id, p.commission_id, p.amount, p.state, c.recipient_id,
            c.recipient_kind, c.plan_id, n.config->'approval'->>'allowSelf' AS own
          FROM incentive_payments p
          JOIN incentive_commissions c ON c.organization_id = p.organization_id
            AND c.id = p.commission_id
          JOIN incentive_plans n ON n.organization_id = c.organization_id AND n.id = c.plan_id
          WHERE p.organization_id = ${ctx.orgId} AND p.id = ANY(${sql.param([...ids])}::uuid[])
          FOR UPDATE OF p`),
      );
      if (rows.length !== new Set(ids).size) throw new NotFoundError();
      if (rows.some((row) => row.state !== (input.paid ? "open" : "paid")))
        throw changedMeanwhile();
      if (
        rows.some(
          (row) =>
            row.recipient_kind === USER && row.recipient_id === ctx.userId && row.own !== "true",
        )
      )
        throw problem("payments", "own_incentive");
      await tx.execute(sql`UPDATE incentive_payments SET state = ${input.paid ? "paid" : "open"},
          paid_on = ${input.paid ? paidOn : null}::date, note = ${input.paid ? note : ""},
          updated_at = now()
        WHERE organization_id = ${ctx.orgId} AND id = ANY(${sql.param([...ids])}::uuid[])`);
      await addHistory(
        tx,
        ctx.orgId,
        rows.map((row) => ({
          plan_id: String(row.plan_id),
          commission_id: String(row.commission_id),
          payment_id: String(row.id),
          kind: input.paid ? ("payment_paid" as const) : ("payment_reopened" as const),
          actor: ctx.userId,
          data: {
            amount: Number(row.amount),
            ...(input.paid ? { day: paidOn } : {}),
            ...(input.paid && note ? { comment: note } : {}),
          },
        })),
      );
    });
  }

  // ---- Plans

  /** A plan reads its module as the system, so one over a team module is for who sets that up. */
  private async assertPlanOpen(ctx: OrgContext, id: string): Promise<void> {
    const closed = await closedSetups(ctx);
    if (!closed.size) return;
    const [plan] = await withOrg(ctx, (tx) => plansIn(tx, ctx.orgId, requireId(id)));
    if (plan && closed.has(plan.event.module)) throw new NotFoundError();
  }

  private async fieldsOf(ctx: OrgContext, module: string): Promise<readonly FieldDefinition[]> {
    const store = await recordStoreOf(ctx);
    if (!store.modules.has(module) || store.made.get(module)?.deletedTime) return [];
    return (await systemRecords(ctx).getModule(module)).fields;
  }

  async plans(ctx: OrgContext): Promise<PlanLine[]> {
    await this.requireManager(ctx);
    const { plans, today } = await withOrg(ctx, async (tx) => ({
      plans: await plansIn(tx, ctx.orgId),
      ...(await clockOf(tx, ctx.orgId, this.now())),
    }));
    const closed = await closedSetups(ctx);
    const open = plans.filter((plan) => !closed.has(plan.event.module));
    return Promise.all(
      open.map(async (plan) => {
        const known = new Set((await this.fieldsOf(ctx, plan.event.module)).map((f) => f.apiName));
        return {
          id: plan.id,
          name: plan.name,
          code: plan.code,
          state: planState(plan, today),
          type: plan.type,
          basis: plan.basis,
          module: plan.event.module,
          from: plan.from,
          to: plan.endedOn ?? plan.to,
          recipients: plan.recipients.length,
          broken: planFields(plan).some((name) => name && !known.has(name.split(".")[0] ?? "")),
        };
      }),
    );
  }

  /** Plans and people the viewer sees incentives of, to filter by. */
  async filters(ctx: OrgContext): Promise<Record<"plans" | "people", Named[]>> {
    const visible = await this.visible(ctx);
    const nameOf = await this.names(ctx);
    return withOrg(ctx, async (tx) => {
      const found = rowsOf(
        await tx.execute(sql`SELECT DISTINCT c.plan_id, p.name, c.recipient_id
          FROM incentive_commissions c JOIN incentive_plans p
            ON p.organization_id = c.organization_id AND p.id = c.plan_id
          WHERE c.organization_id = ${ctx.orgId}
            ${visible ? sql`AND c.recipient_id = ANY(${sql.param(visible)}::text[])` : sql``}`),
      );
      const sorted = (entries: [string, string][]): Named[] =>
        [...new Map(entries)]
          .map(([id, name]) => ({ id, name }))
          .sort((a, b) => a.name.localeCompare(b.name, "tr"));
      return {
        plans: sorted(found.map((row) => [String(row.plan_id), String(row.name)])),
        people: sorted(
          found.map((row) => [String(row.recipient_id), nameOf(String(row.recipient_id))]),
        ),
      };
    });
  }

  async plan(ctx: OrgContext, id: string): Promise<PlanView & { history: HistoryLine[] }> {
    await this.requireManager(ctx);
    requireId(id);
    await this.assertPlanOpen(ctx, id);
    const nameOf = await this.names(ctx);
    return withOrg(ctx, async (tx) => {
      const [plan] = await plansIn(tx, ctx.orgId, id);
      if (!plan) throw new NotFoundError();
      const { today } = await clockOf(tx, ctx.orgId, this.now());
      const history = rowsOf(
        await tx.execute(sql`SELECT * FROM incentive_history WHERE organization_id = ${ctx.orgId}
          AND plan_id = ${id}::uuid AND commission_id IS NULL ORDER BY id DESC LIMIT ${HISTORY}`),
      );
      return {
        ...inputOf(plan),
        id,
        version: plan.version,
        state: planState(plan, today),
        history: history.map((row) => ({
          id: String(row.id),
          kind: row.kind as HistoryKind,
          actor: row.actor ? nameOf(String(row.actor)) : null,
          at: iso(row.created_at),
          data: row.data as Record<string, unknown>,
        })),
      };
    });
  }

  /** What the wizard offers. */
  async choices(ctx: OrgContext): Promise<PlanChoices> {
    await this.requireManager(ctx);
    const access = await getAccessSnapshot(ctx);
    const store = await recordStoreOf(ctx);
    const closed = await closedSetups(ctx);
    const modules: PlanModule[] = [];
    for (const module of store.modules.keys()) {
      const catalogue = catalogueNameOf(module);
      if (!STANDARD_MODULES.includes(module) && !isMadeModule(module)) continue;
      if (closed.has(module) || !can(access, catalogue, "view")) continue;
      const fields = (await this.fieldsOf(ctx, module)).filter(
        (field) => fieldAccess(access, catalogue, field.apiName) !== "hidden",
      );
      if (fields.some(isEarnerField)) modules.push({ module, fields });
    }
    modules.sort(
      (a, b) => rank(STANDARD_MODULES.indexOf(a.module)) - rank(STANDARD_MODULES.indexOf(b.module)),
    );
    const [people, currency, products] = await Promise.all([
      withOrg(ctx, async (tx) => ({
        users: rowsOf(
          await tx.execute(sql`SELECT u.id, u.name FROM memberships m JOIN users u ON u.id = m.user_id
            WHERE m.organization_id = ${ctx.orgId} ORDER BY lower(u.name), u.id`),
        ),
        roles: rowsOf(
          await tx.execute(sql`SELECT id, name FROM access_roles
            WHERE organization_id = ${ctx.orgId} ORDER BY lower(name), id`),
        ),
        groups: rowsOf(
          await tx.execute(sql`SELECT id, name FROM access_groups
            WHERE organization_id = ${ctx.orgId} ORDER BY lower(name), id`),
        ),
        today: (await clockOf(tx, ctx.orgId, this.now())).today,
      })),
      systemRecords(ctx).getHomeCurrency(),
      can(access, "Products", "view")
        ? systemRecords(ctx).readAll("Products", { fields: ["Product_Name"] })
        : [],
    ]);
    const named = (rows: Record<string, unknown>[]) =>
      rows.map((row) => ({ id: String(row.id), name: String(row.name) }));
    return {
      modules,
      users: named(people.users),
      roles: named(people.roles),
      groups: named(people.groups),
      products: products
        .map(({ id, fields }) => ({ id, name: String(fields.Product_Name ?? "") }))
        .sort((a, b) => a.name.localeCompare(b.name, "tr")),
      currency: currency.isoCode,
      today: people.today,
    };
  }

  /** Whether the fields of a plan exist and fit; the codes belong to a step of the wizard. */
  private async fieldProblems(
    ctx: OrgContext,
    plan: PlanInput,
  ): Promise<Partial<Record<PlanStep, string[]>>> {
    const { event, adjustment } = plan;
    const fields = new Map(
      (await this.fieldsOf(ctx, event.module)).map((field) => [field.apiName, field]),
    );
    if (!STANDARD_MODULES.includes(event.module) && !isMadeModule(event.module))
      return { event: ["module"] };
    if ((await closedSetups(ctx)).has(event.module)) return { event: ["module"] };
    if (!fields.size) return { event: ["module"] };
    const found: Partial<Record<PlanStep, string[]>> = {};
    const fits = (name: string | null, test: (field: FieldDefinition) => boolean) => {
      const field = name ? fields.get(name) : undefined;
      return !name || (field !== undefined && test(field));
    };
    if (!fits(event.recipientField, isEarnerField)) found.event = ["recipient_field"];
    if (!fits(event.amountField, ({ dataType }) => dataType === "currency"))
      found.event = ["amount_field"];
    if (!fits(event.dateField, ({ dataType }) => dataType === "date" || dataType === "datetime"))
      found.event = ["date_field"];
    if (event.itemsField && ITEM_FIELDS[event.module] !== event.itemsField)
      found.event = ["items_field"];
    const usable = (criteria: Criteria | null) => {
      if (!criteria) return true;
      try {
        validateCriteria(criteria, fields);
      } catch {
        return false;
      }
      // The system works incentives out, so nobody is "the current user".
      return !JSON.stringify(criteria).includes('"CURRENTUSER"');
    };
    if (!usable(event.criteria)) found.event = ["criteria"];
    if (adjustment.clawback.kind === "criteria" && !usable(adjustment.clawback.criteria))
      found.adjustment = ["criteria"];
    return found;
  }

  /** Stores a plan: anything of a draft, and of one that runs only what promises nothing. */
  async savePlan(
    ctx: OrgContext,
    id: string | null,
    raw: PlanInput,
    version?: number,
  ): Promise<string> {
    await this.requireManager(ctx);
    const input: PlanInput = parseInput(planInputSchema, raw);
    if (id) await this.assertPlanOpen(ctx, id);
    refuse(await this.fieldProblems(ctx, input));
    const saved = await this.unique(() =>
      withOrg(ctx, async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`incentive-plans:${ctx.orgId}`}, 0))`,
        );
        if (!id) {
          const count = (await plansIn(tx, ctx.orgId)).length;
          if (count >= INCENTIVE_LIMITS.plans) throw problem("details", "limit");
          const [row] = rowsOf(
            await tx.execute(sql`INSERT INTO incentive_plans (organization_id, name, code, config,
                from_day, to_day, created_by, updated_by)
              VALUES (${ctx.orgId}, ${input.name}, ${input.code},
                ${JSON.stringify(configOf(input))}::jsonb, ${input.from}, ${input.to},
                ${ctx.userId}, ${ctx.userId}) RETURNING id`),
          );
          const made = String(row?.id);
          await addHistory(tx, ctx.orgId, [
            { plan_id: made, kind: "plan_created", actor: ctx.userId },
          ]);
          return made;
        }
        await lockPlan(tx, requireId(id));
        const [plan] = await plansIn(tx, ctx.orgId, id);
        if (!plan) throw new NotFoundError();
        if (version !== undefined && version !== plan.version) throw changedMeanwhile();
        const before = inputOf(plan);
        const changed = (Object.keys(before) as (keyof PlanInput)[]).filter(
          (key) => canonical(before[key]) !== canonical(input[key]),
        );
        if (!changed.length) return id;
        if (!plan.draft) {
          const { today } = await clockOf(tx, ctx.orgId, this.now());
          if (planState(plan, today) === "ended")
            throw new ConflictError(errorText("incentivePlanEnded", "The plan has ended."));
          const open: readonly (keyof PlanInput)[] = [
            "name",
            "description",
            "recipients",
            "approval",
            "to",
          ];
          if (changed.some((key) => !open.includes(key)))
            throw new ConflictError(
              errorText(
                "incentivePlanRuns",
                "The plan is running. Its rules cannot be changed; end it and make a new one.",
              ),
            );
          if (input.to < today) throw problem("calendar", "past");
          refuse(planProblems(input));
        }
        await tx.execute(sql`UPDATE incentive_plans SET name = ${input.name}, code = ${input.code},
            config = ${JSON.stringify(configOf(input))}::jsonb, from_day = ${input.from},
            to_day = ${input.to}, version = version + 1, updated_by = ${ctx.userId},
            updated_at = now()
          WHERE organization_id = ${ctx.orgId} AND id = ${id}::uuid`);
        await addHistory(tx, ctx.orgId, [
          {
            plan_id: id,
            kind: "plan_changed",
            actor: ctx.userId,
            data: Object.fromEntries(changed.map((key) => [key, [before[key], input[key]]])),
          },
        ]);
        return id;
      }),
    );
    await this.wake(ctx.orgId);
    return saved;
  }

  private async unique<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (pgCode(error) === "23505") throw problem("details", "taken");
      throw error;
    }
  }

  /**
   * Starts a plan. Answers with the names of plans that pay the same people for the same sales,
   * and starts nothing, until `overlap` says that this is meant.
   */
  async activate(
    ctx: OrgContext,
    id: string,
    { overlap = false }: { overlap?: boolean } = {},
  ): Promise<{ overlaps: string[] }> {
    await this.requireManager(ctx);
    requireId(id);
    await this.assertPlanOpen(ctx, id);
    const { home } = await readCurrencies(ctx);
    const [draft] = await withOrg(ctx, (tx) => plansIn(tx, ctx.orgId, id));
    if (!draft) throw new NotFoundError();
    refuse(planProblems(inputOf(draft)));
    refuse(await this.fieldProblems(ctx, inputOf(draft)));
    const overlaps = await withOrg(ctx, async (tx) => {
      await lockPlan(tx, id);
      const plans = await plansIn(tx, ctx.orgId);
      const plan = plans.find((one) => one.id === id);
      if (!plan?.draft || plan.version !== draft.version) throw changedMeanwhile();
      const { today } = await clockOf(tx, ctx.orgId, this.now());
      if (plan.to < today) throw problem("calendar", "past");
      const people = new Set(await expandPeople(tx, ctx.orgId, plan.recipients));
      const same: string[] = [];
      for (const other of plans) {
        if (other.id === id || planState(other, today) === "ended" || other.draft) continue;
        if (other.type !== plan.type || other.event.module !== plan.event.module) continue;
        if (other.from > plan.to || other.to < plan.from || !sharesProducts(plan, other)) continue;
        const theirs = await expandPeople(tx, ctx.orgId, other.recipients);
        if (theirs.some((user) => people.has(user))) same.push(other.name);
      }
      if (same.length && !overlap) return same;
      await tx.execute(sql`UPDATE incentive_plans SET activated_at = now(),
          currency = ${home.isoCode}, places = ${home.decimalPlaces},
          version = version + 1, updated_by = ${ctx.userId}, updated_at = now()
        WHERE organization_id = ${ctx.orgId} AND id = ${id}::uuid`);
      await addHistory(tx, ctx.orgId, [{ plan_id: id, kind: "plan_activated", actor: ctx.userId }]);
      return [];
    });
    this.watched.delete(ctx.orgId);
    await this.wake(ctx.orgId);
    return { overlaps };
  }

  /** Ends a plan today. What it brought stays, and changed sales are still balanced. */
  async endPlan(ctx: OrgContext, id: string): Promise<void> {
    await this.requireManager(ctx);
    requireId(id);
    await this.assertPlanOpen(ctx, id);
    await withOrg(ctx, async (tx) => {
      await lockPlan(tx, id);
      const [plan] = await plansIn(tx, ctx.orgId, id);
      const { today } = await clockOf(tx, ctx.orgId, this.now());
      if (!plan) throw new NotFoundError();
      if (!["active", "scheduled"].includes(planState(plan, today))) throw changedMeanwhile();
      await tx.execute(sql`UPDATE incentive_plans SET ended_on = ${today}::date,
          version = version + 1, updated_by = ${ctx.userId}, updated_at = now()
        WHERE organization_id = ${ctx.orgId} AND id = ${id}::uuid`);
      await addHistory(tx, ctx.orgId, [{ plan_id: id, kind: "plan_ended", actor: ctx.userId }]);
    });
    await this.wake(ctx.orgId);
  }

  /** Only a draft goes away: a plan that ran explains what people earned. */
  async removePlan(ctx: OrgContext, id: string): Promise<string> {
    await this.requireManager(ctx);
    requireId(id);
    await this.assertPlanOpen(ctx, id);
    return withOrg(ctx, async (tx) => {
      const [row] = rowsOf(
        await tx.execute(sql`DELETE FROM incentive_plans WHERE organization_id = ${ctx.orgId}
          AND id = ${id}::uuid AND activated_at IS NULL RETURNING name`),
      );
      if (!row) throw new NotFoundError();
      return String(row.name);
    });
  }
}

const rank = (index: number) => (index < 0 ? STANDARD_MODULES.length : index);
/** A quota says how many sales it counted, not which: some may not be the viewer's to see. */
const visibleDetail = ({ sets, quota }: CommissionDetail): CommissionDetail => ({
  sets,
  ...(quota ? { quota: { ...quota, records: {} } } : {}),
});

function sharesProducts(a: StoredPlan, b: StoredPlan): boolean {
  if (a.basis !== b.basis) return false;
  if (a.basis === "total") return true;
  const all = (plan: StoredPlan) => plan.sets.some(({ products }) => !products);
  if (all(a) || all(b)) return true;
  const ids = new Set(a.sets.flatMap(({ products }) => products?.map(({ id }) => id) ?? []));
  return b.sets.some(({ products }) => products?.some(({ id }) => ids.has(id)));
}

function refuse(problems: Partial<Record<PlanStep, string[]>>): void {
  const found = Object.entries(problems).filter(([, codes]) => codes?.length);
  if (found.length)
    throw new ValidationError(Object.fromEntries(found) as Record<string, string[]>);
}
