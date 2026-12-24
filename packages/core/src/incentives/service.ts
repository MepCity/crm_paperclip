import { type SQL, sql } from "drizzle-orm";
import { getAccessSnapshot } from "../access";
import { catalogueNameOf } from "../access/catalogue";
import { can, fieldAccess } from "../access/evaluate";
import { closedSetups } from "../access/team-setup";
import type { AccessSnapshot } from "../access/types";
import { adminPermitted } from "../access-gate";
import { iso, isUuid, pgCode, rowsOf } from "../approvals/shared";
import type { AppId } from "../apps/model";
import { installedAppsIn } from "../apps/store";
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
import { coveringMasks, withMasks } from "../masking/access";
import type { Criteria, FieldDefinition } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { readCurrencies } from "../records/fixture/currency-service";
import { fixtureSchemaCoordinator } from "../records/fixture/metadata-projection";
import { recordStoreOf } from "../records/fixture/people";
import { validateCriteria } from "../records/fixture/query";
import { isMadeModule } from "../records/made-modules";
import {
  DEAL_REGISTRATIONS,
  linkedId,
  PARTNER_COMPANIES,
  PARTNER_CONTACTS,
  PARTNER_FIELD,
} from "../records/partners";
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
import { followPlan, PARTNER, PARTNER_SOURCES, planFields, systemRecords, USER } from "./follow";
import { Ledger } from "./ledger";
import {
  type Audience,
  audienceOf,
  type CommissionState,
  type EntryKind,
  type EntryState,
  type HistoryKind,
  INCENTIVE_LIMITS,
  ITEM_FIELDS,
  isEarnerField,
  type PartnerScope,
  type PaymentState,
  type PlanInput,
  type PlanState,
  type PlanStep,
  partnerPaths,
  planInputSchema,
  planProblems,
  planState,
} from "./model";
import { type PartnerDirectory, partnerDirectory } from "./partner-directory";
import { Ratio } from "./ratio";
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
  /** The partner program that earns, with its tiers. */
  program?: string;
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
  /** Offered when partner companies earn. */
  partners?: { programs: (Named & { tiers: Named[] })[]; companies: Named[] };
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
  who: "me" | "team" | "partners";
  planId?: string | undefined;
  person?: string | undefined;
  state?: CommissionState | undefined;
  from?: string | undefined;
  to?: string | undefined;
  page?: number | undefined;
  /** Every row, for a file. */
  all?: boolean | undefined;
}

/** What a partner sees in the portal of one commission. */
export interface PartnerCommission {
  id: string;
  day: string;
  period: { from: string; to: string } | null;
  /** Records it is about, for the caller to name as far as the portal shows them. */
  sources: { module: string; id: string }[];
  amount: number;
  state: Exclude<CommissionState, "collecting">;
  payouts: { id: string; amount: number; state: PaymentState; paidOn: string | null }[];
}
export interface PartnerOverview extends Omit<Sums, "earned"> {
  currency: string;
  count: number;
  perPage: number;
  rows: PartnerCommission[];
}
const PARTNER_PAGE = 20;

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
  ...(plan.partners ? { partners: plan.partners } : {}),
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

const KIND_OF: Readonly<Record<Audience, string>> = { users: USER, partners: PARTNER };
const APP_OF: Readonly<Record<Audience, AppId>> = { users: "incentives", partners: "prm" };
const audienceFor = ({ who }: Pick<CommissionFilter, "who">): Audience =>
  who === "partners" ? "partners" : "users";
const added = (a: Sums, b: Sums): Sums => {
  const sum = (key: keyof Sums) => Ratio.sum([a[key], b[key]]).round(6);
  return {
    earned: sum("earned"),
    pending: sum("pending"),
    approved: sum("approved"),
    paid: sum("paid"),
    open: sum("open"),
  };
};

export interface IncentiveDeps {
  jobQueue?: JobQueue;
  now?: () => Date;
}

/** Plans, incentives, their approval and their payments (ADR 0045, ADR 0057). */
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
        await tx.execute(sql`SELECT DISTINCT config->'event'->>'module' AS module,
            config ? 'partners' AS partners
          FROM incentive_plans WHERE organization_id = ${orgId} AND activated_at IS NOT NULL`),
      ),
    );
    const modules = new Set(
      rows.flatMap((row) => [String(row.module), ...(row.partners ? PARTNER_SOURCES : [])]),
    );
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
    const plans = await withOrg(ctx, async (tx) => {
      // What an app left behind rests until it is installed again (ADR 0059).
      const installed = await installedAppsIn(tx, orgId);
      return (await plansIn(tx, orgId)).filter(
        (plan) => !plan.draft && installed.has(APP_OF[audienceOf(plan)]),
      );
    });
    const failures: unknown[] = [];
    for (const plan of plans)
      await followPlan(ctx, plan.id, this.now()).catch((error: unknown) => failures.push(error));
    if (failures.length) throw new AggregateError(failures, "Incentives were not worked out.");
  }

  // ---- Who sees what

  /** Whether the app that this kind of incentive belongs to is installed (ADR 0059). */
  private async installed(ctx: OrgContext, audience: Audience): Promise<boolean> {
    return !(await getAccessSnapshot(ctx)).closedApps?.has(APP_OF[audience]);
  }
  /** Commissions of partners belong to who manages partners, and incentives of people do not. */
  private manages(ctx: OrgContext, audience: Audience): Promise<boolean> {
    return adminPermitted(
      ctx,
      audience === "partners" ? "managePartners" : "manageIncentives",
      getAccessSnapshot,
    );
  }
  private async requireManager(ctx: OrgContext, audience: Audience): Promise<void> {
    if (!(await this.manages(ctx, audience))) throw denied();
  }
  /** The recipients whose incentives the viewer sees; null stands for everybody. */
  private async visible(ctx: OrgContext, audience: Audience): Promise<string[] | null> {
    if (await this.manages(ctx, audience)) return null;
    // A partner is nobody's subordinate; an approver opens what waits for them one by one.
    if (audience === "partners" || !(await this.installed(ctx, audience))) return [];
    const access = await getAccessSnapshot(ctx);
    return [ctx.userId, ...access.subordinateUserIds];
  }

  /** Whether the area has anything for the viewer; decides the entry of the menu. */
  async opens(ctx: OrgContext, audience: Audience = "users"): Promise<boolean> {
    if (await this.manages(ctx, audience)) return true;
    if (!(await this.installed(ctx, audience))) return false;
    return withOrg(ctx, async (tx) => {
      const plans = (await plansIn(tx, ctx.orgId)).filter(
        (plan) => !plan.draft && audienceOf(plan) === audience,
      );
      if (!plans.length) return false;
      const { subordinateUserIds } = await getAccessSnapshot(ctx);
      const own = audience === "partners" ? [] : [ctx.userId, ...subordinateUserIds];
      const [found] = rowsOf(
        await tx.execute(sql`SELECT 1 FROM incentive_commissions
          WHERE organization_id = ${ctx.orgId} AND recipient_kind = ${USER}
            AND recipient_id = ANY(${sql.param(own)}::text[]) LIMIT 1`),
      );
      if (found) return true;
      const [handed] = rowsOf(
        await tx.execute(sql`SELECT 1 FROM incentive_decisions d
          JOIN incentive_commissions c ON c.organization_id = d.organization_id
            AND c.id = d.commission_id
          WHERE d.organization_id = ${ctx.orgId} AND c.recipient_kind = ${KIND_OF[audience]}
            AND (d.delegate_to = ${ctx.userId}::uuid OR d.actor = ${ctx.userId}::uuid) LIMIT 1`),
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

  async home(ctx: OrgContext, audience: Audience = "users"): Promise<IncentiveHome> {
    const [manages, access, currency, waiting, clock] = await Promise.all([
      this.manages(ctx, audience),
      getAccessSnapshot(ctx),
      systemRecords(ctx).getHomeCurrency(),
      this.waitingFor(ctx, audience),
      withOrg(ctx, (tx) => clockOf(tx, ctx.orgId, this.now())),
    ]);
    return {
      manages,
      team: audience === "users" && (manages || access.subordinateUserIds.size > 0),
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
  private directory(ctx: OrgContext, tx: Transaction): Promise<PartnerDirectory> {
    return clockOf(tx, ctx.orgId, this.now()).then(({ timeZone }) =>
      partnerDirectory(tx, ctx, timeZone),
    );
  }
  /** Names recipients of a kind; a merged partner goes by the company it belongs to now. */
  private async recipients(ctx: OrgContext, kind: unknown): Promise<(id: string) => Named> {
    if (kind !== PARTNER) {
      const nameOf = await this.names(ctx);
      return (id) => ({ id, name: nameOf(id) });
    }
    await recordStoreOf(ctx);
    const partners = await withOrg(ctx, (tx) => this.directory(ctx, tx));
    // These lists have no way to lift a mask, so everybody gets it here.
    const masks = coveringMasks(await getAccessSnapshot(ctx), PARTNER_COMPANIES, true);
    return (id) => {
      const root = partners.rootOf(id);
      const Partner_Company_Name = partners.nameOf(root) || partners.nameOf(id);
      const shown = withMasks({ Partner_Company_Name }, masks);
      return { id: root, name: String(shown.Partner_Company_Name ?? "") };
    };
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
    // Who manages the plans of partners sees what they are worked out from, as for programs.
    const module = catalogueNameOf(plan.event.module);
    const field = plan.basis === "items" ? plan.event.itemsField : plan.event.amountField;
    return (
      can(access, module, "view") && (!field || fieldAccess(access, module, field) !== "hidden")
    );
  }

  /** What a list is about, limited to what the viewer sees. */
  private async scope(ctx: OrgContext, filter: CommissionFilter): Promise<SQL> {
    const audience = audienceFor(filter);
    const visible = await this.visible(ctx, audience);
    if (audience === "users" || !filter.person) return this.where(ctx, visible, filter);
    // A partner includes the companies that were merged into it.
    const { person } = filter;
    await recordStoreOf(ctx);
    const family = await withOrg(ctx, async (tx) =>
      (await this.directory(ctx, tx)).familyOf(person),
    );
    return this.where(ctx, visible === null ? family : [], { ...filter, person: undefined });
  }
  private where(ctx: OrgContext, visible: readonly string[] | null, filter: CommissionFilter): SQL {
    const people =
      filter.who === "me"
        ? [ctx.userId]
        : filter.person
          ? [filter.person].filter((id) => !visible || visible.includes(id))
          : visible;
    return sql`c.organization_id = ${ctx.orgId}
      AND c.recipient_kind = ${KIND_OF[audienceFor(filter)]}
      ${people ? sql`AND c.recipient_id = ANY(${sql.param([...people])}::text[])` : sql``}
      ${filter.planId ? sql`AND c.plan_id = ${requireId(filter.planId)}::uuid` : sql``}
      ${filter.state ? sql`AND c.state = ${filter.state}` : sql``}
      ${isDay(filter.from) ? sql`AND c.event_day >= ${filter.from}::date` : sql``}
      ${isDay(filter.to) ? sql`AND c.event_day <= ${filter.to}::date` : sql``}`;
  }

  async commissions(
    ctx: OrgContext,
    filter: CommissionFilter,
  ): Promise<{ rows: CommissionLine[]; count: number }> {
    const where = await this.scope(ctx, filter);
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
    const waiting = new Set((await this.waitingFor(ctx, audienceFor(filter))).map(({ id }) => id));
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
        await tx.execute(sql`SELECT c.id, c.plan_id, c.recipient_kind, c.recipient_id, c.module, c.record_id,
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
    // A list is about one kind of recipient.
    const recipientOf = await this.recipients(ctx, rows[0]?.recipient_kind);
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
            recipient: recipientOf(String(row.recipient_id)),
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
    const where = await this.scope(ctx, filter);
    const kind = KIND_OF[audienceFor(filter)];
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
    const recipientOf = await this.recipients(ctx, kind);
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
    // Companies that were merged are one line.
    const people = new Map<string, Sums & Named>();
    for (const row of of(3)) {
      const line = { ...recipientOf(String(row.recipient_id)), ...sums(row) };
      const same = people.get(line.id);
      people.set(line.id, same ? { ...same, ...added(same, line) } : line);
    }
    return {
      ...sums(of(7)[0]),
      byPerson: [...people.values()].sort(byName),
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
    const found = await withOrg(ctx, async (tx) => {
      const [commission] = await commissionsIn(tx, ctx.orgId, { id });
      if (!commission) throw new NotFoundError();
      const [plan] = await plansIn(tx, ctx.orgId, commission.planId);
      if (!plan || !(await this.installed(ctx, audienceOf(plan)))) throw new NotFoundError();
      const decisions = await decisionsIn(tx, ctx.orgId, [id]);
      const { seats, status } = viewOf(
        plan,
        await approversOf(tx, ctx.orgId, plan),
        commission,
        decisions,
      );
      const visible = await this.visible(ctx, audienceOf(plan));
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
      return { commission, plan, seats, status, entries, history, visible };
    });
    const { commission, plan, seats, entries, history, visible } = found;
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
      payments: await this.paymentRows(
        ctx,
        audienceOf(plan),
        sql`AND p.commission_id = ${id}::uuid`,
      ),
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
  private async waitingFor(ctx: OrgContext, audience: Audience): Promise<{ id: string }[]> {
    if (!(await this.installed(ctx, audience))) return [];
    return withOrg(ctx, async (tx) => {
      const rows = rowsOf(
        await tx.execute(sql`SELECT id, plan_id, recipient_kind, recipient_id, round
          FROM incentive_commissions WHERE organization_id = ${ctx.orgId} AND state = 'pending'
            AND recipient_kind = ${KIND_OF[audience]}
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

  async approvals(
    ctx: OrgContext,
    audience: Audience = "users",
  ): Promise<{ rows: CommissionLine[]; count: number }> {
    const waiting = await this.waitingFor(ctx, audience);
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
      if (!plan || !commission || !(await this.installed(ctx, audienceOf(plan))))
        throw new NotFoundError();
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
        plan,
        new Map([...open(after.seats)].filter((user) => !had.has(user)).map((user) => [user, 1])),
        ctx.userId,
      );
    });
  }

  /** Asks again for what was refused, from the first step of the approval. */
  async resubmit(ctx: OrgContext, id: string): Promise<void> {
    await this.change(ctx, id, async (tx, plan, commission, ledger) => {
      await this.requireManager(ctx, audienceOf(plan));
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
          plan,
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

  private async paymentRows(
    ctx: OrgContext,
    audience: Audience,
    filter: SQL,
  ): Promise<PaymentLine[]> {
    const recipientOf = await this.recipients(ctx, KIND_OF[audience]);
    return withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT p.id, p.commission_id, p.amount, p.state,
            p.paid_on::text AS paid_day, p.note, p.created_at, c.recipient_id,
            n.id AS plan_id,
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
        recipient: recipientOf(String(row.recipient_id)),
        amount: Number(row.amount),
        state: row.state as PaymentState,
        paidOn: row.paid_day === null ? null : String(row.paid_day),
        note: String(row.note),
        at: iso(row.created_at),
      })),
    );
  }

  /** The newest payments of the recipients the viewer sees. */
  async payments(
    ctx: OrgContext,
    state?: PaymentState,
    audience: Audience = "users",
  ): Promise<PaymentLine[]> {
    const visible = await this.visible(ctx, audience);
    return (
      await this.paymentRows(
        ctx,
        audience,
        sql`AND c.recipient_kind = ${KIND_OF[audience]}
          ${visible ? sql`AND c.recipient_id = ANY(${sql.param(visible)}::text[])` : sql``}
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
    const managed = new Set<string>();
    for (const audience of ["users", "partners"] as const)
      if (await this.manages(ctx, audience)) managed.add(KIND_OF[audience]);
    if (!managed.size) throw denied();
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
      if (rows.some((row) => !managed.has(String(row.recipient_kind)))) throw denied();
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

  // ---- What a partner sees of its own

  /**
   * The commissions and payouts of the company of a partner contact, for the portal (ADR 0057).
   * Nothing else leaves here: no plan, rate or base, no approver, comment or note. A quota that
   * still runs would tell the plan, so it is left out until something is earned.
   */
  async ofPartner(orgId: string, contactId: string, page = 1): Promise<PartnerOverview> {
    const ctx = systemOrgContext(orgId);
    const store = await recordStoreOf(ctx);
    const company = linkedId(
      store.modules.get(PARTNER_CONTACTS)?.records.get(contactId)?.fields[PARTNER_FIELD],
      PARTNER_COMPANIES,
    );
    if (!company || !store.modules.get(PARTNER_COMPANIES)?.records.has(company))
      throw new NotFoundError();
    const { isoCode } = await systemRecords(ctx).getHomeCurrency();
    return withOrg(ctx, async (tx) => {
      const family = (await this.directory(ctx, tx)).familyOf(company);
      const own = sql`c.organization_id = ${orgId} AND c.recipient_kind = ${PARTNER}
        AND c.recipient_id = ANY(${sql.param(family)}::text[]) AND c.state <> 'collecting'`;
      const [sums] = rowsOf(
        await tx.execute(sql`SELECT count(*) AS total,
            coalesce(sum(e.pending), 0) AS pending, coalesce(sum(e.approved), 0) AS approved,
            coalesce(sum(p.paid), 0) AS paid, coalesce(sum(p.open), 0) AS open
          FROM incentive_commissions c
          LEFT JOIN LATERAL (SELECT sum(amount) FILTER (WHERE state = 'pending') AS pending,
              sum(amount) FILTER (WHERE state = 'approved') AS approved
            FROM incentive_entries WHERE organization_id = c.organization_id
              AND commission_id = c.id) e ON true
          LEFT JOIN LATERAL (SELECT sum(amount) FILTER (WHERE state = 'paid') AS paid,
              sum(amount) FILTER (WHERE state = 'open') AS open
            FROM incentive_payments WHERE organization_id = c.organization_id
              AND commission_id = c.id) p ON true
          WHERE ${own}`),
      );
      const rows = rowsOf(
        await tx.execute(sql`SELECT c.id, c.module, c.record_id, c.period_from::text AS first_day,
            c.period_to::text AS last_day, c.event_day::text AS event, c.state, pl.link,
            coalesce(e.amount, 0) AS amount,
            coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'amount', p.amount::text,
                'state', p.state, 'paidOn', p.paid_on) ORDER BY p.created_at, p.id)
              FROM incentive_payments p WHERE p.organization_id = c.organization_id
                AND p.commission_id = c.id), '[]'::jsonb) AS payouts
          FROM incentive_commissions c
          JOIN LATERAL (SELECT config->'event'->>'recipientField' AS link FROM incentive_plans
            WHERE organization_id = c.organization_id AND id = c.plan_id) pl ON true
          LEFT JOIN LATERAL (SELECT sum(amount) AS amount FROM incentive_entries
            WHERE organization_id = c.organization_id AND commission_id = c.id
              AND state IN ('pending', 'approved')) e ON true
          WHERE ${own} ORDER BY c.event_day DESC, c.id DESC
          LIMIT ${PARTNER_PAGE} OFFSET ${(Math.max(1, Math.trunc(page)) - 1) * PARTNER_PAGE}`),
      );
      const registrations = [...(store.modules.get(DEAL_REGISTRATIONS)?.records.values() ?? [])];
      return {
        currency: isoCode,
        count: Number(sums?.total ?? 0),
        perPage: PARTNER_PAGE,
        pending: Number(sums?.pending ?? 0),
        approved: Number(sums?.approved ?? 0),
        paid: Number(sums?.paid ?? 0),
        open: Number(sums?.open ?? 0),
        rows: rows.map((row): PartnerCommission => {
          const module = String(row.module);
          const id = row.record_id ? String(row.record_id) : null;
          const [link = "", through] = String(row.link).split(".");
          const record = id ? store.modules.get(module)?.records.get(id) : undefined;
          // A document stands for its deal, the only one of the two a partner can know.
          const deal =
            module === "Deals" ? id : through ? linkedId(record?.fields[link], "Deals") : null;
          const registration = deal
            ? registrations.find((one) => linkedId(one.fields.Registered_Deal, "Deals") === deal)
            : undefined;
          return {
            id: String(row.id),
            day: String(row.event),
            period: row.first_day
              ? { from: String(row.first_day), to: String(row.last_day) }
              : null,
            sources: [
              ...(deal ? [{ module: "Deals", id: deal }] : []),
              ...(registration ? [{ module: DEAL_REGISTRATIONS, id: registration.id }] : []),
              ...(id && !deal && module === "Leads" ? [{ module, id }] : []),
            ],
            amount: Number(row.amount),
            state: row.state as PartnerCommission["state"],
            payouts: (row.payouts as Record<string, unknown>[]).map((one) => ({
              id: String(one.id),
              amount: Number(one.amount),
              state: one.state as PaymentState,
              paidOn: one.paidOn ? String(one.paidOn) : null,
            })),
          };
        }),
      };
    });
  }

  // ---- Plans

  /**
   * Whether the viewer manages this kind of plan. A plan reads its module as the system, so one
   * over a team module is for who sets that up.
   */
  private async assertPlanOpen(ctx: OrgContext, id: string): Promise<void> {
    const managed = {
      users: await this.manages(ctx, "users"),
      partners: await this.manages(ctx, "partners"),
    };
    if (!managed.users && !managed.partners) throw denied();
    const [plan] = await withOrg(ctx, (tx) => plansIn(tx, ctx.orgId, requireId(id)));
    if (!plan) return;
    // A plan of the other kind is not named to somebody who manages one kind only.
    if (!managed[audienceOf(plan)] || (await closedSetups(ctx)).has(plan.event.module))
      throw new NotFoundError();
  }

  private async fieldsOf(ctx: OrgContext, module: string): Promise<readonly FieldDefinition[]> {
    const store = await recordStoreOf(ctx);
    if (!store.modules.has(module) || store.made.get(module)?.deletedTime) return [];
    return (await systemRecords(ctx).getModule(module)).fields;
  }

  async plans(ctx: OrgContext, audience: Audience = "users"): Promise<PlanLine[]> {
    await this.requireManager(ctx, audience);
    const { plans, today } = await withOrg(ctx, async (tx) => ({
      plans: await plansIn(tx, ctx.orgId),
      ...(await clockOf(tx, ctx.orgId, this.now())),
    }));
    const closed = await closedSetups(ctx);
    const open = plans.filter(
      (plan) => audienceOf(plan) === audience && !closed.has(plan.event.module),
    );
    const programs = audience === "partners" ? await this.programs(ctx) : [];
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
          recipients:
            plan.partners?.kind === "companies"
              ? plan.partners.companies.length
              : plan.recipients.length,
          ...(plan.partners?.kind === "program" ? { program: programText(programs, plan) } : {}),
          broken:
            planFields(plan).some((name) => name && !known.has(name.split(".")[0] ?? "")) ||
            (plan.partners?.kind === "program" && !programText(programs, plan)),
        };
      }),
    );
  }

  /** Plans and recipients the viewer sees incentives of, to filter by. */
  async filters(
    ctx: OrgContext,
    audience: Audience = "users",
  ): Promise<Record<"plans" | "people", Named[]>> {
    const visible = await this.visible(ctx, audience);
    const kind = KIND_OF[audience];
    const recipientOf = await this.recipients(ctx, kind);
    return withOrg(ctx, async (tx) => {
      const found = rowsOf(
        await tx.execute(sql`SELECT DISTINCT c.plan_id, p.name, c.recipient_id
          FROM incentive_commissions c JOIN incentive_plans p
            ON p.organization_id = c.organization_id AND p.id = c.plan_id
          WHERE c.organization_id = ${ctx.orgId} AND c.recipient_kind = ${kind}
            ${visible ? sql`AND c.recipient_id = ANY(${sql.param(visible)}::text[])` : sql``}`),
      );
      const sorted = (entries: [string, string][]): Named[] =>
        [...new Map(entries)]
          .map(([id, name]) => ({ id, name }))
          .sort((a, b) => a.name.localeCompare(b.name, "tr"));
      return {
        plans: sorted(found.map((row) => [String(row.plan_id), String(row.name)])),
        people: sorted(
          found.map((row) => {
            const { id, name } = recipientOf(String(row.recipient_id));
            return [id, name];
          }),
        ),
      };
    });
  }

  async plan(ctx: OrgContext, id: string): Promise<PlanView & { history: HistoryLine[] }> {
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

  /** Partner programs with their tiers. */
  private async programs(ctx: OrgContext): Promise<(Named & { tiers: Named[] })[]> {
    const rows = await withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT id, name, kind, tiers FROM partner_programs
          WHERE organization_id = ${ctx.orgId} ORDER BY lower(name), id`),
      ),
    );
    return rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      tiers:
        row.kind === "tiered"
          ? (row.tiers as Named[]).map(({ id, name }) => ({ id: String(id), name: String(name) }))
          : [],
    }));
  }

  /** What the wizard offers. */
  async choices(ctx: OrgContext, audience: Audience = "users"): Promise<PlanChoices> {
    await this.requireManager(ctx, audience);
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
      if (audience === "partners" ? partnerPaths(fields).length : fields.some(isEarnerField))
        modules.push({ module, fields });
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
      ...(audience === "partners"
        ? {
            partners: {
              programs: await this.programs(ctx),
              companies: [...(store.modules.get(PARTNER_COMPANIES)?.records.values() ?? [])]
                .map(({ id, fields }) => ({ id, name: String(fields.Partner_Company_Name ?? "") }))
                .sort((a, b) => a.name.localeCompare(b.name, "tr")),
            },
          }
        : {}),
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
    if (
      plan.partners
        ? event.recipientField && !partnerPaths([...fields.values()]).includes(event.recipientField)
        : !fits(event.recipientField, isEarnerField)
    )
      found.event = ["recipient_field"];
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

  /** Whether the partners that a plan names are there. */
  private async partnerProblems(
    ctx: OrgContext,
    scope: PartnerScope | undefined,
  ): Promise<Partial<Record<PlanStep, string[]>>> {
    if (scope?.kind === "program" && scope.programId) {
      const program = (await this.programs(ctx)).find(({ id }) => id === scope.programId);
      if (!program) return { recipients: ["program"] };
      if (scope.tiers.some((tier) => !program.tiers.some(({ id }) => id === tier)))
        return { recipients: ["tier_gone"] };
    }
    if (scope?.kind === "companies") {
      const store = (await recordStoreOf(ctx)).modules.get(PARTNER_COMPANIES);
      if (scope.companies.some((id) => !store?.records.has(id)))
        return { recipients: ["company_gone"] };
    }
    return {};
  }

  /** Stores a plan: anything of a draft, and of one that runs only what promises nothing. */
  async savePlan(
    ctx: OrgContext,
    id: string | null,
    raw: PlanInput,
    version?: number,
  ): Promise<string> {
    const input: PlanInput = parseInput(planInputSchema, raw);
    const audience = audienceOf(input);
    await this.requireManager(ctx, audience);
    // One kind of recipient earns by a plan, never both.
    if (input.partners) input.recipients = [];
    if (id) await this.assertPlanOpen(ctx, id);
    refuse(await this.fieldProblems(ctx, input));
    const gone = await this.partnerProblems(ctx, input.partners);
    const saved = await this.unique(() =>
      withOrg(ctx, async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`incentive-plans:${ctx.orgId}`}, 0))`,
        );
        if (!id) {
          refuse(gone);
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
        if (audienceOf(plan) !== audience) throw problem("recipients", "invalid");
        const before = inputOf(plan);
        const changed = (Object.keys(before) as (keyof PlanInput)[]).filter(
          (key) => canonical(before[key]) !== canonical(input[key]),
        );
        // A company that is gone since does not keep the rest of the plan from being changed.
        if (changed.includes("partners")) refuse(gone);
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
            // Chosen companies come and go like people; a program is part of what was promised.
            ...(before.partners?.kind === "companies" && input.partners?.kind === "companies"
              ? (["partners"] as const)
              : []),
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
    requireId(id);
    await this.assertPlanOpen(ctx, id);
    const { home } = await readCurrencies(ctx);
    const [draft] = await withOrg(ctx, (tx) => plansIn(tx, ctx.orgId, id));
    if (!draft) throw new NotFoundError();
    refuse(planProblems(inputOf(draft)));
    refuse(await this.fieldProblems(ctx, inputOf(draft)));
    refuse(await this.partnerProblems(ctx, draft.partners));
    const overlaps = await withOrg(ctx, async (tx) => {
      await lockPlan(tx, id);
      const plans = await plansIn(tx, ctx.orgId);
      const plan = plans.find((one) => one.id === id);
      if (!plan?.draft || plan.version !== draft.version) throw changedMeanwhile();
      const { today } = await clockOf(tx, ctx.orgId, this.now());
      if (plan.to < today) throw problem("calendar", "past");
      const people = new Set(await expandPeople(tx, ctx.orgId, plan.recipients));
      const partners = plan.partners ? await this.directory(ctx, tx) : null;
      const same: string[] = [];
      for (const other of plans) {
        if (other.id === id || planState(other, today) === "ended" || other.draft) continue;
        if (other.type !== plan.type || other.event.module !== plan.event.module) continue;
        if (other.from > plan.to || other.to < plan.from || !sharesProducts(plan, other)) continue;
        if (audienceOf(other) !== audienceOf(plan)) continue;
        if (plan.partners && other.partners && partners) {
          if (sharesPartners(plan.partners, other.partners, partners, today)) same.push(other.name);
          continue;
        }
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
  ...(quota && sets.length ? { quota: { ...quota, records: {} } } : {}),
});

function sharesProducts(a: StoredPlan, b: StoredPlan): boolean {
  if (a.basis !== b.basis) return false;
  if (a.basis === "total") return true;
  const all = (plan: StoredPlan) => plan.sets.some(({ products }) => !products);
  if (all(a) || all(b)) return true;
  const ids = new Set(a.sets.flatMap(({ products }) => products?.map(({ id }) => id) ?? []));
  return b.sets.some(({ products }) => products?.some(({ id }) => ids.has(id)));
}

/** Whether two plans can pay the same partner, as the partners stand today. */
function sharesPartners(
  a: PartnerScope,
  b: PartnerScope,
  { rootOf, placeOn }: PartnerDirectory,
  today: string,
): boolean {
  if (a.kind === "program" && b.kind === "program")
    return (
      a.programId === b.programId &&
      (!a.tiers.length || !b.tiers.length || a.tiers.some((tier) => b.tiers.includes(tier)))
    );
  if (a.kind === "companies" && b.kind === "companies") {
    const own = new Set(a.companies.map(rootOf));
    return b.companies.some((id) => own.has(rootOf(id)));
  }
  const [program, chosen] = a.kind === "program" ? [a, b] : [b, a];
  if (program.kind !== "program" || chosen.kind !== "companies") return false;
  return chosen.companies.some((id) => {
    const place = placeOn(rootOf(id), today);
    return (
      place !== null &&
      place !== "inactive" &&
      place.programId === program.programId &&
      (!program.tiers.length || program.tiers.includes(place.tierId ?? ""))
    );
  });
}
const programText = (programs: readonly (Named & { tiers: Named[] })[], plan: StoredPlan) => {
  const scope = plan.partners;
  if (scope?.kind !== "program") return "";
  const program = programs.find(({ id }) => id === scope.programId);
  const tiers = program?.tiers.filter(({ id }) => scope.tiers.includes(id)) ?? [];
  return [program?.name ?? "", tiers.map(({ name }) => name).join(", ")].filter(Boolean).join(": ");
};

function refuse(problems: Partial<Record<PlanStep, string[]>>): void {
  const found = Object.entries(problems).filter(([, codes]) => codes?.length);
  if (found.length)
    throw new ValidationError(Object.fromEntries(found) as Record<string, string[]>);
}
