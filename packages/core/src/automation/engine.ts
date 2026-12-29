import { randomUUID } from "node:crypto";
import { type SQL, sql } from "drizzle-orm";
import type { TaskNoticeSubject } from "../activity-automation/task-notices";
import { isUuid, rowsOf } from "../approvals/shared";
import { moduleInstalled } from "../apps";
import type { CircuitStarter } from "../circuits/service";
import { databaseNow } from "../database";
import { isDatabaseFailure } from "../database-failure";
import { isAppError } from "../errors";
import type { JobQueue } from "../jobs";
import type { FieldDefinition, FieldValue, RecordData } from "../records/contract";
import { matches } from "../records/fixture/query";
import { isRestricted } from "../records/restrictions";
import type {
  RecordSet,
  RecordWriteEvent,
  RecordWriteObserver,
  WriteOrigin,
} from "../records/write-observer";
import { outsideOrg, systemOrgContext } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { allView } from "../transfer/import";
import { type FunctionStarter, runAction, type StepResult, type WorkflowMail } from "./actions";
import { type ConnectedHost, followConnected } from "./connected/follow";
import {
  automationTx,
  organizationFiscalYear,
  organizationWorkDays,
  organizationZone,
} from "./database";
import { resolveActions } from "./library";
import {
  type ActionItem,
  criteriaTree,
  type OffsetUnit,
  type RunAction,
  type RunReason,
  type RunStatus,
  type RunTrigger,
  type ScheduledActions,
  type StoredWorkflowRule,
} from "./model";
import { changedFields, type RuleRecordsFactory, sameFieldValue } from "./records";
import { askedSql, requestOf, runRow, type StoredRun, workflowRow } from "./rows";
import { automationJobQueue, scheduleDate, scheduleRun } from "./schedule";
import { fieldInstant, nextDateRun, shift, type WorkDays } from "./time";
import { NO_RULES } from "./types";
import { sendWebhook, type WebhookSender } from "./webhook";

export interface AutomationEngineOptions {
  records: RuleRecordsFactory;
  taskNoticeSubject?: TaskNoticeSubject;
  sendMail?: WorkflowMail;
  /** Where scheduled actions and date rules wait; the application shares one with all its work. */
  jobQueue?: JobQueue;
  webhook?: WebhookSender;
  /** Without it, actions that run a function fail. */
  functions?: FunctionStarter;
  /** Without it, actions that start a circuit fail. */
  circuits?: CircuitStarter;
  now?: () => Date;
  /** Zone of calendar days and times of day in rules; by default the organization's own. */
  timeZone?: (orgId: string) => Promise<string>;
  /** Working days that offsets in business days count; by default the organization's own. */
  workDays?: (orgId: string) => Promise<WorkDays>;
}

/** The rules that led to a write, oldest first; empty for a person's own write. */
interface Chain {
  rootId: string;
  path: readonly string[];
}

/** How a write service reports to the rules. */
export interface AutomationObserverOptions {
  /** Answer the writer before the actions ran; the runs are stored first, so none is lost. */
  background?: boolean;
  /** Takes the actions, for a writer that must finish something else before they may run. */
  defer?: (work: () => Promise<void>) => void;
  /** Who else hears of the write; stored with it for a delivery after a crash. */
  origin?: WriteOrigin;
}

/**
 * The processes whose decision led to these rules. They stand in a run's path as
 * `approval:<process id>`, so a restart does not forget them.
 */
const DECISION = "approval:";
export const decidedIn = (path: readonly string[]): string[] =>
  path.flatMap((step) => (step.startsWith(DECISION) ? [step.slice(DECISION.length)] : []));

/** Rules and triggers of connected workflows; other steps only say what else had a part. */
const turns = (path: readonly string[]) =>
  path.filter((step) => !step.includes(":") || step.startsWith("trigger:"));

/**
 * The origin of a write by a cadence, a journey or a repeat rule (`step`). `cause` is the origin
 * of the write that moved it, so a rule that already had its turn does not start over.
 */
export function automatedOrigin(step: string, cause?: WriteOrigin | null): WriteOrigin {
  const { rootId, path, askedAt } = cause ?? {};
  return {
    kind: "rules",
    ...(askedAt === undefined ? {} : { askedAt }),
    rootId: typeof rootId === "string" ? rootId : randomUUID(),
    path: [...(Array.isArray(path) ? path : []), step],
  };
}

/** Writes only the rules hear of: web forms, and field updates of an approval decision. */
export const rulesOnlyOrigin = (options: { userId?: string; processId?: string } = {}) => ({
  kind: "rules",
  ...(options.userId ? { userId: options.userId } : {}),
  ...(options.processId ? { path: [`${DECISION}${options.processId}`] } : {}),
});

/** What rules will do with a record by themselves, unless it changes before. */
export interface UpcomingRun {
  id: string;
  ruleName: string;
  dueAt: string;
  actions: RunAction["action"]["kind"][];
}

/** Takes over the actions of stored runs; undefined does them at once. */
type Start = ((work: () => Promise<void>) => void) | undefined;

/** One thing that happened to one record. */
interface Occurrence {
  key: string;
  module: string;
  record: RecordData;
  label: string;
  /** The kinds this event can start; `edit` and `field` need the changed fields. */
  event: "create" | "edit" | "delete" | "note";
  changed: ReadonlySet<string>;
  /** Empty for a write by the system: then a rule acts for whoever saved it last. */
  actorUserId: string;
  chain: Chain;
  /** When a date rule came due; an event is due when it happens. */
  dueAt?: Date;
  /** As in `RecordWriteEvent`. */
  askedAt?: string | null;
}

/** Rules may trigger each other this deep, and one original change may start this many runs. */
export const MAX_CHAIN = 8;
export const MAX_RUNS_PER_CHANGE = 100;
const LEASE_MS = 5 * 60_000;
/** A date that has just passed still counts, for example "at the due time" set to now. */
const GRACE_MS = 5 * 60_000;
const QUIET_MS = 50;
const QUIET_AT_MOST_MS = 30_000;

export class AutomationEngine {
  private readonly jobs: JobQueue;
  private readonly background = new Set<Promise<void>>();

  constructor(private readonly options: AutomationEngineOptions) {
    this.jobs = options.jobQueue ?? automationJobQueue();
  }

  private zone(orgId: string): Promise<string> {
    return (this.options.timeZone ?? organizationZone)(orgId);
  }
  /** Nobody is there when a rule's time comes: records are read in the organization's zone. */
  private async system(orgId: string, userId: string): Promise<OrgContext> {
    return { ...systemOrgContext(orgId, userId), timeZone: await this.zone(orgId) };
  }

  /** Read only for offsets that count them. */
  private async workDays(orgId: string, unit: OffsetUnit): Promise<WorkDays | undefined> {
    if (unit !== "business_days") return undefined;
    return (this.options.workDays ?? organizationWorkDays)(orgId);
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  /**
   * Reacts to committed writes. The record store repeats a delivery that did not finish, also
   * after a crash (ADR 0020 §7); the event ids keep every rule at one run per change.
   */
  observer(
    ctx: OrgContext,
    { background = false, defer, origin }: AutomationObserverOptions = {},
  ): RecordWriteObserver {
    const { rootId, path, userId } = origin ?? {};
    const writer = typeof userId === "string" ? { ...ctx, userId } : ctx;
    const chain = (): Chain => ({
      rootId: typeof rootId === "string" ? rootId : randomUUID(),
      path: Array.isArray(path) ? path : [],
    });
    const start =
      defer ?? (background ? (work: () => Promise<void>) => this.inBackground(work) : undefined);
    return {
      complete: true,
      ...(origin ? { origin } : {}),
      assertEditable: async () => {},
      afterWrite: (event) => {
        if (background) this.heard = Date.now();
        return outsideOrg(() => this.afterWrite(writer, event, chain(), start));
      },
      afterDelete: (deleted) => outsideOrg(() => this.afterDelete(writer, deleted, chain(), start)),
    };
  }

  private async afterDelete(
    ctx: OrgContext,
    { module, records = [], eventId = randomUUID(), askedAt }: RecordSet,
    chain: Chain,
    start: Start,
  ) {
    if (!records.length) return;
    const rules = await this.rules(ctx.orgId, sql`module = ${module}`);
    for (const record of records)
      await this.handle(
        ctx,
        {
          key: `delete:${eventId}:${record.id}`,
          module,
          record,
          label: labelOf(record),
          event: "delete",
          changed: new Set(),
          actorUserId: ctx.userId,
          chain,
          askedAt,
        },
        start,
        rules,
      );
  }

  private async afterWrite(
    ctx: OrgContext,
    event: RecordWriteEvent,
    chain: Chain,
    start: Start,
  ): Promise<void> {
    const key = event.eventId ?? randomUUID();
    await this.startRules(ctx, event, key, chain, start);
    // After the rules, as the reference orders them; before what follows a transition.
    const connected = await followConnected(this.connectedHost(ctx), ctx.orgId, event, {
      key,
      userId: ctx.userId,
      chain,
    });
    if (connected.length) {
      if (start) start(() => this.runAll(ctx, connected));
      else await this.runAll(ctx, connected);
    }
    if (!event.transition?.actions.length) return;
    const stored = await this.storeTransition(ctx, event, event.transition, key, chain);
    if (!stored) return;
    if (start) start(() => this.runAll(ctx, [stored]));
    else await this.runAll(ctx, [stored]);
  }

  private connectedHost(ctx: OrgContext): ConnectedHost {
    const records = this.options.records(ctx, null);
    return {
      now: () => this.now(),
      fields: async (module) => (await records.getModule(module)).fields,
      get: (module, id) => gone(records.get(module, id)),
      matcher: async (module, userId) => {
        const { fields } = await records.getModule(module);
        const known = new Map(fields.map((field) => [field.apiName, field]));
        const runtime = {
          userId,
          now: this.now(),
          timeZone: await this.zone(ctx.orgId),
          fiscalYear: await organizationFiscalYear(ctx.orgId),
        };
        return (record, criteria) => {
          const tree = criteriaTree(criteria);
          return !tree || matches(record, tree, runtime, known);
        };
      },
      room: (tx, chain) => this.room(tx, ctx.orgId, chain),
    };
  }

  /** How much a change and what followed it may still start; null when it is over the limit. */
  private async room(
    tx: Transaction,
    orgId: string,
    chain: Chain,
  ): Promise<{ stopped: boolean } | null> {
    const count = Number(
      rowsOf(
        await tx.execute(sql`SELECT count(*) AS count FROM automation_runs
          WHERE organization_id = ${orgId} AND root_id = ${chain.rootId}`),
      )[0]?.count,
    );
    if (count > MAX_RUNS_PER_CHANGE) return null;
    return {
      stopped: turns(chain.path).length >= MAX_CHAIN || count === MAX_RUNS_PER_CHANGE,
    };
  }

  /** The run of what follows a blueprint transition; null when this write already has it. */
  private async storeTransition(
    { orgId, userId }: OrgContext,
    event: RecordWriteEvent,
    transition: NonNullable<RecordWriteEvent["transition"]>,
    key: string,
    chain: Chain,
  ): Promise<string | null> {
    const path = [...chain.path, `blueprint:${transition.blueprintId}`];
    return automationTx(orgId, async (tx) => {
      const actions = await resolveActions(tx, orgId, transition.actions);
      const [row] = rowsOf(
        await tx.execute(sql`INSERT INTO automation_runs (organization_id, event_key, blueprint_id,
            rule_name, module, record_id, record_label, trigger, branch, status, actions,
            actor_user_id, root_id, path, created_at, asked_at)
          VALUES (${orgId}, ${key}, ${transition.blueprintId}, ${transition.blueprintName},
            ${event.module}, ${event.record.id}, ${event.label || labelOf(event.record)},
            'transition', 0, 'pending', ${JSON.stringify(actions)}::jsonb, ${userId},
            ${chain.rootId}, ${JSON.stringify(path)}::jsonb, ${this.now().toISOString()}::timestamptz,
            ${askedSql(event.askedAt)})
          ON CONFLICT (organization_id, event_key) WHERE blueprint_id IS NOT NULL
          DO NOTHING RETURNING id`),
      );
      return row ? String(row.id) : null;
    });
  }

  /** Does what a wizard's save button starts, once per `key`; the record is already stored. */
  async followWizard(
    ctx: OrgContext,
    save: {
      key: string;
      wizard: { id: string; name: string; module: string };
      record: RecordData;
      actions: readonly RunAction["action"][];
    },
  ): Promise<void> {
    const { key, wizard, record } = save;
    const actions = save.actions.map((action) => ({ action, state: "pending" }));
    const id = await automationTx(ctx.orgId, async (tx) => {
      const [row] = rowsOf(
        await tx.execute(sql`INSERT INTO automation_runs (organization_id, event_key, wizard_id,
            rule_name, module, record_id, record_label, trigger, branch, status, actions,
            actor_user_id, root_id, path, created_at)
          VALUES (${ctx.orgId}, ${key}, ${wizard.id}, ${wizard.name}, ${wizard.module},
            ${record.id}, ${labelOf(record)}, 'wizard', 0, 'pending',
            ${JSON.stringify(actions)}::jsonb, ${ctx.userId}, ${randomUUID()},
            ${JSON.stringify([`wizard:${wizard.id}`])}::jsonb,
            ${this.now().toISOString()}::timestamptz)
          ON CONFLICT (organization_id, event_key) WHERE wizard_id IS NOT NULL
          DO NOTHING RETURNING id`),
      );
      return row ? String(row.id) : null;
    });
    if (id) this.inBackground(() => outsideOrg(() => this.runAll(ctx, [id])));
  }

  /** Stores approval work in the same transaction as its decision. Recovery uses the usual queue. */
  async storeApprovalActions(
    tx: Transaction,
    ctx: OrgContext,
    source: {
      requestId: string;
      processId: string;
      module: string;
      recordId: string;
      label: string;
      name: string;
    },
    key: string,
    actions: readonly RunAction[],
  ): Promise<string | null> {
    if (!actions.length) return null;
    const [row] = rowsOf(
      await tx.execute(sql`INSERT INTO automation_runs
        (organization_id, event_key, approval_request_id, rule_name, module, record_id, record_label,
          trigger, branch, status, actions, actor_user_id, root_id, path)
      VALUES (${ctx.orgId}, ${key}, ${source.requestId}, ${source.name}, ${source.module},
        ${source.recordId}, ${source.label}, 'approval', 0, 'pending',
        ${JSON.stringify(actions)}::jsonb, ${ctx.userId}, ${randomUUID()},
        ${JSON.stringify([`${DECISION}${source.processId}`])}::jsonb)
      ON CONFLICT (organization_id, approval_request_id, event_key) WHERE approval_request_id IS NOT NULL
      DO NOTHING RETURNING id`),
    );
    return row ? String(row.id) : null;
  }

  private async startRules(
    ctx: OrgContext,
    event: RecordWriteEvent,
    key: string,
    chain: Chain,
    start: Start,
  ): Promise<void> {
    const base = { key, actorUserId: ctx.userId, chain, askedAt: event.askedAt };
    if (event.module === "Notes") {
      const parent = event.record.fields.Parent_Id as { module?: string; id?: string } | null;
      if (event.kind !== "create" || !parent?.module || !parent.id) return;
      if (!(await this.rules(ctx.orgId, sql`module = ${parent.module}`)).length) return;
      const record = await gone(this.options.records(ctx, null).get(parent.module, parent.id));
      if (!record) return;
      await this.handle(
        ctx,
        {
          ...base,
          module: parent.module,
          record,
          label: labelOf(record),
          event: "note",
          changed: new Set(),
        },
        start,
      );
      return;
    }
    const rules = await this.rules(ctx.orgId, sql`module = ${event.module}`);
    const open = event.kind === "edit" ? await this.openRuns(ctx.orgId, event) : [];
    if (!rules.length && !open.length) return;
    const { fields } = await this.options.records(ctx, null).getModule(event.module);
    const changed =
      event.kind === "edit"
        ? changedFields(fields, event.previous?.fields ?? {}, event.record.fields)
        : new Set<string>();
    if (event.kind === "edit" && changed.size === 0) return;
    await this.moveScheduled(ctx.orgId, open, event.record, changed);
    await this.scheduleDates(ctx.orgId, rules, [event.record]);
    await this.handle(
      ctx,
      {
        ...base,
        module: event.module,
        record: event.record,
        label: event.label || labelOf(event.record),
        event: event.kind,
        changed,
      },
      start,
      rules,
      fields,
    );
  }

  /** Stores a run for every rule this occurrence starts, then does them in rule order. */
  private async handle(
    ctx: OrgContext,
    occurrence: Occurrence,
    start: Start,
    knownRules?: readonly StoredWorkflowRule[],
    knownFields?: readonly FieldDefinition[],
  ): Promise<void> {
    if (occurrence.chain.path.includes(NO_RULES)) return;
    const { module, record } = occurrence;
    const rules = (knownRules ?? (await this.rules(ctx.orgId, sql`module = ${module}`))).filter(
      (rule) => triggerOf(rule, occurrence) !== null && !occurrence.chain.path.includes(rule.id),
    );
    if (!rules.length) return;
    const definitions =
      knownFields ?? (await this.options.records(ctx, null).getModule(module)).fields;
    // All rules see the record as this change left it, whatever the first of them does to it.
    const stored: string[] = [];
    for (const rule of rules) {
      const branch = await this.matchingBranch(
        ctx.orgId,
        rule,
        record,
        definitions,
        occurrence.actorUserId || rule.updatedBy,
      );
      if (branch === -1) continue;
      stored.push(...(await this.store(ctx.orgId, rule, branch, occurrence)));
    }
    if (!stored.length) return;
    if (start) start(() => this.runAll(ctx, stored));
    else await this.runAll(ctx, stored);
  }

  private async runAll(ctx: OrgContext, runIds: readonly string[]) {
    for (const id of runIds) await this.run(ctx, id);
  }

  private inBackground(work: () => Promise<void>) {
    const job: Promise<void> = this.lastJob
      .then(() => this.quiet())
      .then(work)
      .catch((error) => console.error("Automation run failed", error))
      .finally(() => this.background.delete(job));
    this.lastJob = job;
    this.background.add(job);
  }
  /** When a bulk write was last heard of. */
  private heard = 0;
  /** Lets a bulk write finish telling of its records first: its member waits for that. */
  private async quiet(): Promise<void> {
    const longest = Date.now() + QUIET_AT_MOST_MS;
    while (Date.now() - this.heard < QUIET_MS && Date.now() < longest)
      await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
  }
  /** Background work runs one after the other, so a large import cannot flood the database. */
  private lastJob: Promise<void> = Promise.resolve();

  /** Resolves when no background work is left. */
  async idle(): Promise<void> {
    while (this.background.size) await Promise.all(this.background);
  }

  private async rules(orgId: string, where: SQL): Promise<StoredWorkflowRule[]> {
    return automationTx(orgId, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT * FROM workflow_rules
          WHERE organization_id = ${orgId} AND active AND ${where} ORDER BY position, id`),
      ).map(workflowRow),
    );
  }

  /** Index of the first condition the record meets, or -1. */
  private async matchingBranch(
    orgId: string,
    rule: StoredWorkflowRule,
    record: RecordData,
    definitions: readonly FieldDefinition[],
    userId: string,
  ): Promise<number> {
    const fields = new Map(definitions.map((field) => [field.apiName, field]));
    const fiscal = rule.branches.some(({ criteria }) =>
      /"[A-Z]+_F[YQ]"/.test(JSON.stringify(criteria)),
    );
    const runtime = {
      userId,
      now: this.now(),
      timeZone: await this.zone(orgId),
      fiscalYear: fiscal ? await organizationFiscalYear(orgId) : undefined,
    };
    return rule.branches.findIndex(({ criteria }) => {
      const tree = criteriaTree(criteria);
      return !tree || matches(record, tree, runtime, fields);
    });
  }

  /** Returns the ids of the runs to do now; scheduled ones get a job in the same transaction. */
  private async store(
    orgId: string,
    rule: StoredWorkflowRule,
    branchIndex: number,
    occurrence: Occurrence,
  ): Promise<string[]> {
    const branch = rule.branches[branchIndex] as StoredWorkflowRule["branches"][number];
    const { record, chain } = occurrence;
    const trigger = triggerOf(rule, occurrence) ?? "date";
    const snapshot = occurrence.event === "delete" ? JSON.stringify(record.fields) : null;
    const now = this.now();
    return automationTx(orgId, async (tx) => {
      const { askedAt } = occurrence;
      // Other moments count from when it happened, by the clock that also says when mail may leave.
      const from =
        this.options.now?.() ??
        (askedAt ? new Date(askedAt) : branch.scheduled.length ? await databaseNow(tx) : now);
      if ("repeat" in rule.trigger && !rule.trigger.repeat && trigger !== "create") {
        // Serialise per rule and record, or two edits at once would both be the first.
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${rule.id}:${record.id}`}, 0))`,
        );
        const earlier = await tx.execute(sql`SELECT 1 FROM automation_runs
          WHERE organization_id = ${orgId} AND rule_id = ${rule.id} AND record_id = ${record.id}
            AND trigger <> 'create' AND event_key NOT LIKE ${`${occurrence.key}%`} LIMIT 1`);
        if (earlier.rows.length) return [];
      }
      const room = await this.room(tx, orgId, chain);
      if (!room) return [];
      const { stopped } = room;
      const insert = async (
        items: readonly ActionItem[],
        scheduled: ScheduledActions | null,
      ): Promise<string | null> => {
        const due = scheduled ? await this.dueAt(orgId, scheduled, record, from) : null;
        const status: RunStatus = stopped ? "skipped" : scheduled ? "scheduled" : "pending";
        const reason: RunReason | null = stopped
          ? "loop_limit"
          : scheduled && !due
            ? "date_empty"
            : null;
        const actions = await resolveActions(tx, orgId, items);
        const inserted = rowsOf(
          await tx.execute(sql`INSERT INTO automation_runs (organization_id, event_key, rule_id,
              rule_name, module, record_id, record_label, trigger, branch, status, reason, actions,
              snapshot, scheduled_id, due_at, actor_user_id, root_id, path, created_at, finished_at,
              asked_at)
            VALUES (${orgId}, ${scheduled ? `${occurrence.key}:${scheduled.id}` : occurrence.key},
              ${rule.id}, ${rule.name}, ${occurrence.module}, ${record.id}, ${occurrence.label},
              ${trigger}, ${branchIndex}, ${status}, ${reason},
              ${JSON.stringify(actions)}::jsonb,
              ${snapshot}::jsonb, ${scheduled?.id ?? null},
              ${(due ?? (scheduled ? null : occurrence.dueAt))?.toISOString() ?? null}::timestamptz,
              ${occurrence.actorUserId || rule.updatedBy},
              ${chain.rootId}, ${JSON.stringify([...chain.path, rule.id])}::jsonb,
              ${now.toISOString()}::timestamptz,
              ${stopped ? now.toISOString() : null}::timestamptz, ${askedSql(askedAt)})
            ON CONFLICT (organization_id, event_key, rule_id) DO NOTHING RETURNING id`),
        )[0]?.id as string | undefined;
        if (inserted && due && !stopped)
          await scheduleRun(this.jobs, orgId, inserted, {
            module: occurrence.module,
            recordId: record.id,
            due: due.getTime(),
          });
        return inserted && status === "pending" ? inserted : null;
      };
      const immediate = branch.actions.length ? await insert(branch.actions, null) : null;
      for (const scheduled of branch.scheduled) await insert(scheduled.actions, scheduled);
      return immediate ? [immediate] : [];
    });
  }

  private async dueAt(
    orgId: string,
    scheduled: ScheduledActions,
    record: RecordData,
    from: Date,
  ): Promise<Date | null> {
    const zone = await this.zone(orgId);
    const base =
      scheduled.from === "trigger"
        ? from.getTime()
        : fieldInstant(record.fields[scheduled.from], zone);
    if (base === null) return null;
    const amount = scheduled.direction === "before" ? -scheduled.amount : scheduled.amount;
    const workDays = await this.workDays(orgId, scheduled.unit);
    return new Date(shift(base, amount, scheduled.unit, zone, workDays));
  }

  private async openRuns(
    orgId: string,
    event: Pick<RecordWriteEvent, "module" | "record">,
  ): Promise<StoredRun[]> {
    return automationTx(orgId, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT * FROM automation_runs
          WHERE organization_id = ${orgId} AND status = 'scheduled'
            AND module = ${event.module} AND record_id = ${event.record.id}`),
      ).map(runRow),
    );
  }

  /**
   * The scheduled actions that wait for this record and the next day of each date rule, soonest
   * first. Left out is what would do nothing as the record is now, by the checks made when due.
   */
  async upcoming(orgId: string, module: string, recordId: string): Promise<UpcomingRun[]> {
    const rules = await this.rules(orgId, sql`module = ${module}`);
    if (!rules.length) return [];
    const records = this.options.records(await this.system(orgId, rules[0]?.updatedBy ?? ""), null);
    const record = await gone(records.get(module, recordId));
    if (!record) return [];
    const { fields } = await records.getModule(module);
    const kinds = async (items: readonly ActionItem[]) =>
      (await automationTx(orgId, (tx) => resolveActions(tx, orgId, items))).map(
        ({ action }) => action.kind,
      );
    const upcoming: UpcomingRun[] = [];
    for (const run of await this.openRuns(orgId, { module, record })) {
      const rule = rules.find(({ id }) => id === run.ruleId);
      const waits = rule?.branches[run.branch]?.scheduled.some(({ id }) => id === run.scheduledId);
      if (
        rule &&
        waits &&
        run.dueAt &&
        (await this.matchingBranch(orgId, rule, record, fields, run.actorUserId)) === run.branch
      )
        upcoming.push({
          id: run.id,
          ruleName: rule.name,
          dueAt: run.dueAt,
          actions: run.actions.map(({ action }) => action.kind),
        });
    }
    const zone = await this.zone(orgId);
    for (const rule of rules) {
      if (rule.trigger.kind !== "date") continue;
      const due = nextDateRun(
        rule.trigger,
        record.fields[rule.trigger.field],
        this.now().getTime(),
        zone,
        await this.workDays(orgId, rule.trigger.unit),
      );
      if (due === null) continue;
      const branch = await this.matchingBranch(orgId, rule, record, fields, rule.updatedBy);
      const actions = rule.branches[branch]?.actions ?? [];
      if (actions.length)
        upcoming.push({
          id: `${rule.id}:${due}`,
          ruleName: rule.name,
          dueAt: new Date(due).toISOString(),
          actions: await kinds(actions),
        });
    }
    return upcoming.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  }

  private async timingOf(orgId: string, run: StoredRun): Promise<ScheduledActions | null> {
    const [rule] = await this.rules(orgId, sql`id = ${run.ruleId}`);
    return rule?.branches[run.branch]?.scheduled.find(({ id }) => id === run.scheduledId) ?? null;
  }

  /** Follows the date fields that scheduled actions count from. */
  private async moveScheduled(
    orgId: string,
    runs: readonly StoredRun[],
    record: RecordData,
    changed: ReadonlySet<string>,
  ) {
    for (const run of runs) {
      const timing = await this.timingOf(orgId, run);
      if (!timing || !changed.has(timing.from)) continue;
      await this.reschedule(orgId, run, await this.dueAt(orgId, timing, record, this.now()));
    }
  }

  private async reschedule(orgId: string, run: StoredRun, due: Date | null) {
    await automationTx(orgId, async (tx) => {
      await tx.execute(sql`UPDATE automation_runs SET status = 'scheduled', claimed_until = NULL,
          due_at = ${due?.toISOString() ?? null}::timestamptz, reason = ${due ? null : "date_empty"}
        WHERE organization_id = ${orgId} AND id = ${run.id} AND finished_at IS NULL`);
      // The job of the earlier time finds another due time and does nothing.
      if (due) await this.enqueueRun(orgId, run, due);
    });
  }

  private enqueueRun(orgId: string, run: StoredRun, due: Date) {
    return scheduleRun(this.jobs, orgId, run.id, {
      module: run.module,
      recordId: run.recordId,
      due: due.getTime(),
    });
  }

  /** Puts the next run of date rules on the clock for these records. */
  private async scheduleDates(
    orgId: string,
    rules: readonly StoredWorkflowRule[],
    records: readonly RecordData[],
    from = this.now().getTime() - GRACE_MS,
  ) {
    if (!rules.some((rule) => rule.trigger.kind === "date")) return;
    const zone = await this.zone(orgId);
    await automationTx(orgId, async () => {
      for (const rule of rules) {
        if (rule.trigger.kind !== "date") continue;
        const workDays = await this.workDays(orgId, rule.trigger.unit);
        for (const record of records) {
          const value = record.fields[rule.trigger.field];
          const due = nextDateRun(rule.trigger, value, from, zone, workDays);
          // A job of an earlier date finds that the date moved and does nothing.
          if (due !== null)
            await scheduleDate(this.jobs, orgId, rule.id, {
              module: rule.module,
              recordId: record.id,
              due,
            });
        }
      }
    });
  }

  /** Called when a date rule was saved or switched on: only dates still to come count. */
  async scheduleExisting(ctx: OrgContext, ruleId: string): Promise<void> {
    const rules = await this.rules(ctx.orgId, sql`id = ${ruleId}`);
    const [rule] = rules;
    if (rule?.trigger.kind !== "date") return;
    const records = this.options.records(ctx, null);
    const view = await allView(records, rule.module);
    for (let page = 1; ; page++) {
      const result = await records.list(rule.module, { viewId: view.id, page, perPage: 100 });
      await this.scheduleDates(ctx.orgId, rules, result.records, this.now().getTime());
      if (!result.moreRecords) return;
    }
  }

  /** The organization's zone or working days changed: puts everything on the clock again. */
  async daysChanged(orgId: string): Promise<void> {
    for (const rule of await this.rules(orgId, sql`trigger->>'kind' = 'date'`))
      await this.scheduleExisting(await this.system(orgId, rule.updatedBy), rule.id);
    const waiting = await automationTx(orgId, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT * FROM automation_runs
          WHERE organization_id = ${orgId} AND status = 'scheduled'`),
      ).map(runRow),
    );
    for (const run of waiting) {
      const timing = await this.timingOf(orgId, run);
      if (!timing || timing.from === "trigger") continue;
      const ctx = await this.system(orgId, run.actorUserId);
      const record = await gone(this.options.records(ctx, null).get(run.module, run.recordId));
      if (record)
        await this.reschedule(orgId, run, await this.dueAt(orgId, timing, record, this.now()));
    }
  }

  /** Puts runs back on the queue that a stopped server left behind or that lost their job. */
  async recover(orgId: string): Promise<void> {
    // Background work of this process is about to do its own runs.
    if (this.background.size) return;
    const now = this.now();
    const waiting = await automationTx(orgId, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT * FROM automation_runs WHERE organization_id = ${orgId}
          AND ((status = 'pending' AND created_at < ${new Date(now.getTime() - 60_000).toISOString()}::timestamptz
              AND (claimed_until IS NULL OR claimed_until < ${now.toISOString()}::timestamptz))
            OR (status = 'scheduled' AND due_at < ${new Date(now.getTime() - GRACE_MS).toISOString()}::timestamptz))
          ORDER BY created_at LIMIT 1000`),
      ).map(runRow),
    );
    for (const run of waiting)
      await automationTx(orgId, () =>
        this.enqueueRun(orgId, run, new Date(run.dueAt ?? run.createdAt)),
      );
  }

  /** Whether a job of this run and due time still has something to do. */
  async isDue(orgId: string, runId: string, due: number): Promise<boolean> {
    const run = await this.load(orgId, runId);
    return (
      run?.status === "pending" ||
      (run?.status === "scheduled" && run.dueAt !== null && Date.parse(run.dueAt) === due)
    );
  }

  /** A function that a run started ended badly: the run shows it, also when it is closed already. */
  async functionFailed(orgId: string, runId: string): Promise<void> {
    await automationTx(orgId, (tx) =>
      tx.execute(sql`UPDATE automation_runs SET status = 'failed'
        WHERE organization_id = ${orgId} AND id = ${runId} AND finished_at IS NOT NULL`),
    );
  }

  /** Shows on the run that its job failed for good. */
  async giveUp(orgId: string, runId: string): Promise<void> {
    const run = await this.load(orgId, runId);
    if (run?.status === "pending" || run?.status === "scheduled")
      await this.close(orgId, run, "failed", "error");
  }

  /** A date rule's day for one record. */
  async runDate(
    orgId: string,
    { ruleId, recordId, due }: { ruleId: string; recordId: string; due: number },
  ): Promise<void> {
    if (!isUuid(ruleId)) return;
    const [rule] = await this.rules(orgId, sql`id = ${ruleId}`);
    if (rule?.trigger.kind !== "date") return;
    const ctx = await this.system(orgId, rule.updatedBy);
    const records = this.options.records(ctx, null);
    const record = await gone(records.get(rule.module, recordId));
    if (!record) return;
    const value = record.fields[rule.trigger.field];
    const workDays = await this.workDays(orgId, rule.trigger.unit);
    if (nextDateRun(rule.trigger, value, due, await this.zone(orgId), workDays) === due) {
      const { fields } = await records.getModule(rule.module);
      const branch = await this.matchingBranch(orgId, rule, record, fields, rule.updatedBy);
      // Rules over an app that is not installed rest; their next date is planned all the same.
      if (branch !== -1 && (await moduleInstalled(orgId, rule.module))) {
        const runs = await this.store(orgId, rule, branch, {
          key: `date:${recordId}:${new Date(due).toISOString()}`,
          module: rule.module,
          record,
          label: labelOf(record),
          event: "edit",
          changed: new Set(),
          actorUserId: rule.updatedBy,
          chain: { rootId: randomUUID(), path: [] },
          dueAt: new Date(due),
        });
        await this.runAll(ctx, runs);
      }
    }
    await this.scheduleDates(orgId, [rule], [record], due + 1);
  }

  /** The actions of a run whose time has come, or that a stopped server left undone. */
  async runScheduled(orgId: string, runId: string): Promise<void> {
    const run = await this.load(orgId, runId);
    if (!run) return;
    const ctx = await this.system(orgId, run.actorUserId);
    if (run.status === "pending") return this.run(ctx, run.id, true);
    if (run.status !== "scheduled") return;
    const timing = await this.timingOf(orgId, run);
    if (!timing) return this.close(orgId, run, "skipped", "rule_off");
    const records = this.options.records(ctx, null);
    const record = await gone(records.get(run.module, run.recordId));
    if (!record) return this.close(orgId, run, "skipped", "record_gone");
    const now = this.now();
    if (timing.from !== "trigger") {
      const due = await this.dueAt(orgId, timing, record, now);
      if (!due || due > now) return this.reschedule(orgId, run, due);
    }
    const [rule] = await this.rules(orgId, sql`id = ${run.ruleId}`);
    const { fields } = await records.getModule(run.module);
    if (
      !rule ||
      (await this.matchingBranch(orgId, rule, record, fields, run.actorUserId)) !== run.branch
    )
      return this.close(orgId, run, "skipped", "no_match");
    await automationTx(orgId, (tx) =>
      tx.execute(sql`UPDATE automation_runs SET status = 'pending'
        WHERE organization_id = ${orgId} AND id = ${run.id} AND status = 'scheduled'`),
    );
    await this.run(ctx, run.id, true);
  }

  private async load(orgId: string, runId: string): Promise<StoredRun | null> {
    if (!isUuid(runId)) return null;
    const [row] = await automationTx(orgId, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT * FROM automation_runs
          WHERE organization_id = ${orgId} AND id = ${runId}`),
      ),
    );
    return row ? runRow(row) : null;
  }

  private async close(
    orgId: string,
    run: StoredRun,
    status: RunStatus,
    reason: RunReason | null,
  ): Promise<void> {
    await automationTx(orgId, (tx) =>
      tx.execute(sql`UPDATE automation_runs SET reason = ${reason},
          status = CASE WHEN ${FUNCTION_FAILED} THEN 'failed' ELSE ${status} END,
          actions = ${JSON.stringify(run.actions)}::jsonb, claimed_until = NULL,
          finished_at = ${this.now().toISOString()}::timestamptz
        WHERE organization_id = ${orgId} AND id = ${run.id}
          AND (approval_request_id IS NULL OR status IN ('pending', 'scheduled'))`),
    );
  }

  /** Does the actions of one run. Whoever claims it first does it; a second caller does nothing. */
  private async run(ctx: OrgContext, runId: string, forJob = false): Promise<void> {
    const { orgId } = ctx;
    const now = this.now();
    const claimed = await automationTx(orgId, async (tx) =>
      rowsOf(
        await tx.execute(sql`UPDATE automation_runs
          SET claimed_until = ${new Date(now.getTime() + LEASE_MS).toISOString()}::timestamptz
          WHERE organization_id = ${orgId} AND id = ${runId} AND status = 'pending'
            AND NOT EXISTS (SELECT 1 FROM automation_runs prior
              WHERE prior.organization_id = automation_runs.organization_id
                AND prior.approval_request_id = automation_runs.approval_request_id
                AND prior.status = 'pending'
                AND prior.event_key < automation_runs.event_key)
            AND (claimed_until IS NULL OR claimed_until < ${now.toISOString()}::timestamptz)
          RETURNING *`),
      ),
    );
    if (!claimed[0]) return;
    const run = runRow(claimed[0]);
    // What was planned before the app of the module was removed is not done (ADR 0059).
    if (!(await moduleInstalled(orgId, run.module)))
      return this.close(orgId, run, "skipped", "app_removed");
    try {
      // The rule acts for the organization: its zone, not the one of whoever triggered it.
      const timeZone = await this.zone(orgId);
      const fiscalYear = await organizationFiscalYear(orgId);
      await this.perform(
        { ...ctx, userId: run.actorUserId, timeZone, ...(fiscalYear ? { fiscalYear } : {}) },
        run,
        timeZone,
      );
    } catch (error) {
      if (error instanceof CancelledApprovalRun) return;
      // Only the log could not be written; the lease lets the next round finish the run.
      console.error("Automation run failed", error);
      // A job waits longer each time the database fails it, so it gives the run back first.
      if (!forJob || !isDatabaseFailure(error)) return;
      await automationTx(orgId, (tx) =>
        tx.execute(sql`UPDATE automation_runs SET claimed_until = NULL
          WHERE organization_id = ${orgId} AND id = ${runId}`),
      ).catch(() => undefined);
      throw error;
    }
  }

  private async perform(ctx: OrgContext, run: StoredRun, timeZone: string): Promise<void> {
    const { orgId } = ctx;
    const observer = this.observer(ctx, {
      origin: {
        kind: "rule",
        rootId: run.rootId,
        path: run.path,
        askedAt: requestOf(run) ?? "",
      },
    });
    const records = this.options.records(ctx, {
      name: run.ruleName,
      observer,
      decided: decidedIn(run.path),
      ...(run.approvalRequestId
        ? {
            approval: { requestId: run.approvalRequestId, module: run.module, id: run.recordId },
          }
        : {}),
    });
    const snapshot = run.snapshot as Record<string, FieldValue> | null;
    const save = (extra?: Parameters<typeof automationTx<void>>[1]) =>
      automationTx(orgId, async (tx) => {
        const updated =
          await tx.execute(sql`UPDATE automation_runs SET actions = ${JSON.stringify(run.actions)}::jsonb
          WHERE organization_id = ${orgId} AND id = ${run.id}
            AND (approval_request_id IS NULL OR status = 'pending') RETURNING id`);
        if (run.approvalRequestId && !updated.rows.length) throw new CancelledApprovalRun();
        await extra?.(tx);
      });
    await this.updateTogether(run, records);
    await save();
    for (const [index, step] of run.actions.entries()) {
      if (step.state === "started") {
        // The server stopped after the call was sent or just before; a second call is worse.
        Object.assign(step, { state: "failed", reason: "interrupted" });
        continue;
      }
      const { action } = step;
      if (step.state !== "pending" || action.kind === "saved") continue;
      let result: StepResult;
      try {
        const record = snapshot
          ? { id: run.recordId, fields: snapshot }
          : await gone(records.get(run.module, run.recordId));
        result = record
          ? await runAction({
              ctx,
              run,
              index,
              action,
              record,
              deleted: snapshot !== null,
              records,
              timeZone,
              now: this.now(),
              webhook: this.options.webhook ?? sendWebhook,
              functions: this.options.functions,
              circuits: this.options.circuits,
              taskNoticeSubject: this.options.taskNoticeSubject,
              sendMail: this.options.sendMail,
              beforeSend: () => {
                step.state = "started";
                return save();
              },
            })
          : { state: "skipped", reason: "record_gone" };
        const { also, ...outcome } = result;
        Object.assign(step, outcome);
        await save(also);
      } catch (error) {
        // The run stays open and is taken up again; the step did not fail on its own.
        if (error instanceof CancelledApprovalRun || isDatabaseFailure(error)) throw error;
        // The record is safe already: note the failure and go on with the next action.
        Object.assign(step, failureOf(error));
        await save();
      }
    }
    const states = run.actions.map((step) => step.state);
    const status: RunStatus = states.includes("failed")
      ? "failed"
      : states.includes("not_sent")
        ? "not_sent"
        : states.includes("done")
          ? "done"
          : "skipped";
    await this.close(orgId, run, status, null);
  }

  /**
   * Writes the field updates a run starts with as one change, so other rules see one edit. When
   * they are refused together, the caller tries each alone and one bad value stops only itself.
   */
  private async updateTogether(run: StoredRun, records: ReturnType<RuleRecordsFactory>) {
    const leading = run.actions.slice(
      0,
      run.actions.findIndex((step) => step.action.kind !== "field_update") >>> 0,
    );
    if (leading.length < 2 || leading.some((step) => step.state !== "pending")) return;
    const input = Object.fromEntries(
      leading.flatMap(({ action }) =>
        action.kind === "field_update" ? [[action.field, action.value]] : [],
      ),
    );
    try {
      const record = await records.get(run.module, run.recordId);
      if (Object.entries(input).some(([f, value]) => !sameFieldValue(record.fields[f], value)))
        await records.update(run.module, run.recordId, input);
      for (const step of leading) step.state = "done";
    } catch (error) {
      if (!isAppError(error)) throw error;
    }
  }
}

/** Erasure removed the data that this approval action would have used. */
class CancelledApprovalRun extends Error {}

/** Whether a function of this run has failed before the run itself was closed. */
const FUNCTION_FAILED = sql`EXISTS (SELECT 1 FROM function_runs f
  WHERE f.organization_id = automation_runs.organization_id
    AND f.automation_run_id = automation_runs.id AND f.status = 'failed')`;

function failureOf(error: unknown): Pick<RunAction, "state" | "reason" | "detail"> {
  if (isAppError(error) && error.code.startsWith("record_locked"))
    return {
      state: "failed",
      reason: isRestricted(error) ? "processing_stopped" : "approval_lock",
    };
  const fieldErrors = (error as { fieldErrors?: Record<string, string[]> }).fieldErrors;
  const detail = fieldErrors
    ? Object.entries(fieldErrors)
        .map(([field, messages]) => `${field}: ${messages.join(" ")}`)
        .join("; ")
    : error instanceof Error
      ? error.message
      : String(error);
  return { state: "failed", reason: "error", detail: detail.slice(0, 500) };
}

async function gone<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (error) {
    if (isAppError(error) && error.code === "not_found") return null;
    throw error;
  }
}

const NAME_FIELDS = [
  "Full_Name",
  "Deal_Name",
  "Account_Name",
  "Subject",
  "Event_Title",
  "Product_Name",
  "Campaign_Name",
  "Solution_Title",
];
const labelOf = (record: RecordData): string => {
  for (const name of NAME_FIELDS) {
    const value = record.fields[name];
    if (typeof value === "string" && value) return value;
  }
  return record.id;
};

/** What about this event starts the rule; null when it does not. */
function triggerOf(rule: StoredWorkflowRule, occurrence: Occurrence): RunTrigger | null {
  const { trigger } = rule;
  const { event, changed, record } = occurrence;
  if (trigger.kind === "note") return event === "note" ? "note" : null;
  if (trigger.kind === "record") {
    if (event === "delete") return trigger.on === "delete" ? "delete" : null;
    if (event === "create")
      return trigger.on === "create" || trigger.on === "create_or_edit" ? "create" : null;
    if (event === "edit" && changed.size > 0)
      return trigger.on === "edit" || trigger.on === "create_or_edit" ? "edit" : null;
    return null;
  }
  if (trigger.kind === "field") {
    if (event !== "edit") return null;
    const hit = ({ field, to }: (typeof trigger.fields)[number]) =>
      changed.has(field) && (to === undefined || sameFieldValue(record.fields[field], to));
    return (trigger.match === "all" ? trigger.fields.every(hit) : trigger.fields.some(hit))
      ? "field"
      : null;
  }
  return null;
}
