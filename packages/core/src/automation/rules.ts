import { type SQL, sql } from "drizzle-orm";
import { isAdmin, isUuid, pgCode, requireProcessAdmin, rowsOf } from "../approvals/shared";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { type FunctionArgument, fitsArgument } from "../functions/model";
import { EmailTemplateStore } from "../mail/templates";
import type { FieldDefinition } from "../records/contract";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import type { AutomationEngine } from "./engine";
import type {
  AutomationRun,
  RuleAction,
  RunAction,
  StoredAssignmentRule,
  StoredWorkflowRule,
} from "./model";
import { assignmentRow, runRow, workflowRow } from "./rows";
import { parseAssignment, parseWorkflow } from "./validate";

export type RuleKind = "workflow" | "assignment";
const TABLE: Record<RuleKind, SQL> = {
  workflow: sql`workflow_rules`,
  assignment: sql`assignment_rules`,
};

export interface RuleUsage {
  total: number;
  failed: number;
  notSent: number;
  lastRunAt: string | null;
}

/** How the functions these runs started are doing, by run and step. */
async function functionSteps(
  tx: Transaction,
  orgId: string,
  runIds: readonly string[],
): Promise<Map<string, Pick<RunAction, "state" | "reason" | "functionRunId">>> {
  if (!runIds.length) return new Map();
  const rows = rowsOf(
    await tx.execute(sql`SELECT id, automation_run_id, automation_step, status FROM function_runs
      WHERE organization_id = ${orgId} AND automation_run_id IN (${sql.join(
        runIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`),
  );
  return new Map(
    rows.map((row) => [
      `${row.automation_run_id}:${row.automation_step}`,
      {
        functionRunId: String(row.id),
        ...(row.status === "failed"
          ? { state: "failed" as const, reason: "function_failed" as const }
          : row.status === "done"
            ? { state: "done" as const }
            : { state: "started" as const, reason: "function_waiting" as const }),
      },
    ]),
  );
}

type Branches = StoredWorkflowRule["branches"];
const actionsOf = ({ actions, scheduled }: Branches[number]) => [
  ...actions,
  ...scheduled.flatMap((entry) => entry.actions),
];
const emailTemplateIds = (branches: Branches): ReadonlySet<string> =>
  new Set(
    branches
      .flatMap(actionsOf)
      .flatMap((action) =>
        action.kind === "email" && action.templateId ? [action.templateId.toLowerCase()] : [],
      ),
  );

/** Setup of workflow and assignment rules. Every call checks the caller's profile. */
export class AutomationRules {
  constructor(
    private readonly options: {
      engine: Pick<AutomationEngine, "scheduleExisting">;
      fields: (ctx: OrgContext, module: string) => Promise<readonly FieldDefinition[]>;
    },
  ) {}

  private async managed<T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    try {
      return await withOrg(ctx, async (tx) => {
        await requireProcessAdmin(tx, ctx);
        return work(tx);
      });
    } catch (error) {
      if (pgCode(error) === "23505")
        throw new ConflictError("A rule with this name already exists for the module.");
      throw error;
    }
  }

  private async fieldsOf(ctx: OrgContext, input: unknown): Promise<readonly FieldDefinition[]> {
    const module = (input as { module?: unknown } | null)?.module;
    if (typeof module !== "string") throw new ValidationError({ module: ["invalid"] });
    try {
      return await this.options.fields(ctx, module);
    } catch (error) {
      if (error instanceof NotFoundError) throw new ValidationError({ module: ["invalid"] });
      throw error;
    }
  }

  listWorkflows(ctx: OrgContext): Promise<StoredWorkflowRule[]> {
    return this.managed(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT * FROM workflow_rules WHERE organization_id = ${ctx.orgId}
          ORDER BY module, position, id`),
      ).map(workflowRow),
    );
  }

  listAssignments(ctx: OrgContext): Promise<StoredAssignmentRule[]> {
    return this.managed(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT * FROM assignment_rules WHERE organization_id = ${ctx.orgId}
          ORDER BY updated_at DESC, id`),
      ).map(assignmentRow),
    );
  }

  /** Names of the rules somebody without setup rights may choose, for imports and web forms. */
  async activeAssignments(
    ctx: OrgContext,
    module: string,
  ): Promise<{ id: string; name: string; description: string }[]> {
    return withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT id, name, description FROM assignment_rules
          WHERE organization_id = ${ctx.orgId} AND module = ${module} AND active ORDER BY name`),
      ).map((row) => ({
        id: String(row.id),
        name: String(row.name),
        description: String(row.description),
      })),
    );
  }

  /** Roles and groups a rule can name; its managers need no right to manage them. */
  directory(ctx: OrgContext): Promise<Record<"roles" | "groups", { id: string; name: string }[]>> {
    return this.managed(ctx, async (tx) => {
      const names = async (table: SQL) =>
        rowsOf(
          await tx.execute(sql`SELECT id, name FROM ${table}
            WHERE organization_id = ${ctx.orgId} ORDER BY name, id`),
        ).map((row) => ({ id: String(row.id), name: String(row.name) }));
      return { roles: await names(sql`access_roles`), groups: await names(sql`access_groups`) };
    });
  }

  private async row(tx: Transaction, ctx: OrgContext, kind: RuleKind, id: string) {
    const [row] = isUuid(id)
      ? rowsOf(
          await tx.execute(sql`SELECT * FROM ${TABLE[kind]}
            WHERE organization_id = ${ctx.orgId} AND id = ${id} FOR UPDATE`),
        )
      : [];
    if (!row) throw new NotFoundError("Rule not found.");
    return row;
  }

  getWorkflow(ctx: OrgContext, id: string): Promise<StoredWorkflowRule> {
    return this.managed(ctx, async (tx) => workflowRow(await this.row(tx, ctx, "workflow", id)));
  }

  getAssignment(ctx: OrgContext, id: string): Promise<StoredAssignmentRule> {
    return this.managed(ctx, async (tx) =>
      assignmentRow(await this.row(tx, ctx, "assignment", id)),
    );
  }

  /** Creates a rule, or replaces `id` when it still has `revision`. */
  async saveWorkflow(
    ctx: OrgContext,
    input: unknown,
    existing?: { id: string; revision: number },
  ): Promise<StoredWorkflowRule> {
    const rule = parseWorkflow(input, await this.fieldsOf(ctx, input));
    const templates = emailTemplateIds(rule.branches);
    const own = templates.size
      ? new Set((await new EmailTemplateStore(ctx).list()).map((template) => template.id))
      : new Set<string>();
    const saved = await this.managed(ctx, async (tx) => {
      await this.checkTargets(tx, ctx, rule);
      await this.checkFunctions(tx, ctx, rule, existing?.id);
      if (templates.size) {
        // Somebody else's choice may stay in the rule although this person cannot open it.
        const kept = existing
          ? emailTemplateIds(workflowRow(await this.row(tx, ctx, "workflow", existing.id)).branches)
          : new Set<string>();
        await this.checkTemplates(tx, ctx, rule, (id) => own.has(id) || kept.has(id));
      }
      const values = sql`${rule.name}, ${rule.description}, ${rule.active},
        ${JSON.stringify(rule.trigger)}::jsonb, ${JSON.stringify(rule.branches)}::jsonb, ${ctx.userId}`;
      if (!existing) {
        // New rules run last; the lock keeps two of them from taking the same place.
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${ctx.orgId}:${rule.module}`}, 0))`,
        );
        return workflowRow(
          rowsOf(
            await tx.execute(sql`INSERT INTO workflow_rules (organization_id, module, name,
                description, active, trigger, branches, updated_by, created_by, position)
              VALUES (${ctx.orgId}, ${rule.module}, ${values}, ${ctx.userId},
                (SELECT coalesce(max(position), 0) + 1 FROM workflow_rules
                  WHERE organization_id = ${ctx.orgId} AND module = ${rule.module}))
              RETURNING *`),
          )[0] as Record<string, unknown>,
        );
      }
      const current = workflowRow(await this.row(tx, ctx, "workflow", existing.id));
      if (current.revision !== existing.revision) throw stale();
      if (current.module !== rule.module) throw new ValidationError({ module: ["invalid"] });
      return workflowRow(
        rowsOf(
          await tx.execute(sql`UPDATE workflow_rules
            SET (name, description, active, trigger, branches, updated_by) = ROW(${values}),
              revision = revision + 1, updated_at = now()
            WHERE organization_id = ${ctx.orgId} AND id = ${existing.id} RETURNING *`),
        )[0] as Record<string, unknown>,
      );
    });
    if (saved.active) await this.options.engine.scheduleExisting(ctx, saved.id);
    return saved;
  }

  async saveAssignment(
    ctx: OrgContext,
    input: unknown,
    existing?: { id: string; revision: number },
  ): Promise<StoredAssignmentRule> {
    const rule = parseAssignment(input, await this.fieldsOf(ctx, input));
    return this.managed(ctx, async (tx) => {
      const values = sql`${rule.name}, ${rule.description}, ${rule.active},
        ${JSON.stringify(rule.entries)}::jsonb, ${rule.defaultOwnerId}, ${ctx.userId}`;
      if (!existing)
        return assignmentRow(
          rowsOf(
            await tx.execute(sql`INSERT INTO assignment_rules (organization_id, module, name,
                description, active, entries, default_owner, updated_by, created_by)
              VALUES (${ctx.orgId}, ${rule.module}, ${values}, ${ctx.userId}) RETURNING *`),
          )[0] as Record<string, unknown>,
        );
      const current = assignmentRow(await this.row(tx, ctx, "assignment", existing.id));
      if (current.revision !== existing.revision) throw stale();
      if (current.module !== rule.module) throw new ValidationError({ module: ["invalid"] });
      return assignmentRow(
        rowsOf(
          await tx.execute(sql`UPDATE assignment_rules
            SET (name, description, active, entries, default_owner, updated_by) = ROW(${values}),
              revision = revision + 1, updated_at = now()
            WHERE organization_id = ${ctx.orgId} AND id = ${existing.id} RETURNING *`),
        )[0] as Record<string, unknown>,
      );
    });
  }

  /** An assignment rule named by an action must exist for the same module. */
  private async checkTargets(
    tx: Transaction,
    ctx: OrgContext,
    rule: ReturnType<typeof parseWorkflow>,
  ) {
    for (const [index, branch] of rule.branches.entries())
      for (const action of actionsOf(branch)) {
        if (action.kind !== "assign_owner" || action.to.kind !== "rule") continue;
        const target = await this.row(tx, ctx, "assignment", action.to.id).catch(() => null);
        if (target?.module !== rule.module)
          throw new ValidationError({ [`branches.${index}.actions`]: ["assignment_rule"] });
      }
  }

  /**
   * Only administrators choose what a function runs for, and it then has their rights. An action
   * that stays as it was keeps its person, whoever saves the rest of the rule.
   */
  private async checkFunctions(
    tx: Transaction,
    ctx: OrgContext,
    rule: ReturnType<typeof parseWorkflow>,
    existing?: string,
  ) {
    const all = rule.branches.flatMap((branch, index) =>
      actionsOf(branch).flatMap((action) =>
        action.kind === "function" ? [{ action, index }] : [],
      ),
    );
    if (!all.length) return;
    const before = existing
      ? workflowRow(await this.row(tx, ctx, "workflow", existing))
          .branches.flatMap(actionsOf)
          .flatMap((action) => (action.kind === "function" ? [action] : []))
      : [];
    const admin = await isAdmin(tx, ctx);
    for (const { action, index } of all) {
      const at = `branches.${index}.actions`;
      const kept = before.find((old) => sameCall(old, action));
      if (!kept && !admin) throw new ValidationError({ [at]: ["function_admin"] });
      action.runAs = kept?.runAs ?? ctx.userId;
      if (kept) continue;
      const [fn] = rowsOf(
        await tx.execute(sql`SELECT category, arguments FROM functions
          WHERE organization_id = ${ctx.orgId} AND id = ${action.functionId} FOR KEY SHARE`),
      );
      if (fn?.category !== "automation") throw new ValidationError({ [at]: ["function"] });
      const list = fn.arguments as FunctionArgument[];
      const fits = action.arguments.every(({ name, from }) => {
        const argument = list.find((candidate) => candidate.name === name);
        return argument && (from.kind !== "value" || fitsArgument(argument.type, from.value));
      });
      if (!fits) throw new ValidationError({ [at]: ["function_arguments"] });
    }
  }

  /** An email can use an active template of the same module that `usable` accepts. */
  private async checkTemplates(
    tx: Transaction,
    ctx: OrgContext,
    rule: ReturnType<typeof parseWorkflow>,
    usable: (id: string) => boolean,
  ) {
    const active = new Set(
      rowsOf(
        await tx.execute(sql`SELECT id FROM email_templates
          WHERE organization_id = ${ctx.orgId} AND module = ${rule.module} AND status = 'active'`),
      ).map((row) => String(row.id)),
    );
    for (const [index, branch] of rule.branches.entries())
      for (const id of emailTemplateIds([branch]))
        if (!active.has(id) || !usable(id))
          throw new ValidationError({ [`branches.${index}.actions`]: ["email_template"] });
  }

  async setActive(ctx: OrgContext, kind: RuleKind, id: string, active: boolean): Promise<void> {
    await this.managed(ctx, async (tx) => {
      const row = await this.row(tx, ctx, kind, id);
      if (kind === "assignment" && active) {
        const rule = assignmentRow(row);
        if (!rule.entries.length && !rule.defaultOwnerId)
          throw new ValidationError({ entries: ["required"] });
      }
      await tx.execute(sql`UPDATE ${TABLE[kind]} SET active = ${active}, updated_by = ${ctx.userId},
          updated_at = now(), revision = revision + 1
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
    });
    if (kind === "workflow" && active) await this.options.engine.scheduleExisting(ctx, id);
  }

  async remove(ctx: OrgContext, kind: RuleKind, id: string): Promise<void> {
    await this.managed(ctx, async (tx) => {
      await this.row(tx, ctx, kind, id);
      await tx.execute(sql`DELETE FROM ${TABLE[kind]}
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
    });
  }

  /** A switched-off copy under a free name, so it can be changed before it acts. */
  async clone(ctx: OrgContext, kind: RuleKind, id: string, copyName: string): Promise<string> {
    return this.managed(ctx, async (tx) => {
      const row = await this.row(tx, ctx, kind, id);
      const taken = new Set(
        rowsOf(
          await tx.execute(sql`SELECT lower(name) AS name FROM ${TABLE[kind]}
            WHERE organization_id = ${ctx.orgId} AND module = ${row.module}`),
        ).map((other) => String(other.name)),
      );
      let name = "";
      for (let count = 1; !name || taken.has(name.toLowerCase()); count++) {
        const suffix = count === 1 ? "" : ` ${count}`;
        name = copyName.trim().slice(0, 120 - suffix.length) + suffix;
      }
      const columns =
        kind === "workflow"
          ? sql`description, trigger, branches`
          : sql`description, entries, default_owner`;
      const position =
        kind === "workflow"
          ? [
              sql`, position`,
              sql`, (SELECT max(position) + 1 FROM workflow_rules
                WHERE organization_id = ${ctx.orgId} AND module = ${row.module})`,
            ]
          : [sql``, sql``];
      const [copy] = rowsOf(
        await tx.execute(sql`INSERT INTO ${TABLE[kind]} (organization_id, module, name, active,
            created_by, updated_by, ${columns}${position[0]})
          SELECT organization_id, module, ${name}, false, ${ctx.userId}, ${ctx.userId},
            ${columns}${position[1]}
          FROM ${TABLE[kind]} WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING id`),
      );
      return String(copy?.id);
    });
  }

  /** `ids` must be all workflow rules of the module, in the order they should run. */
  async reorder(ctx: OrgContext, module: string, ids: readonly string[]): Promise<void> {
    await this.managed(ctx, async (tx) => {
      const current = rowsOf(
        await tx.execute(sql`SELECT id FROM workflow_rules
          WHERE organization_id = ${ctx.orgId} AND module = ${module} ORDER BY id FOR UPDATE`),
      ).map((row) => String(row.id));
      if (current.length !== ids.length || current.some((id) => !ids.includes(id))) throw stale();
      for (const [index, id] of ids.entries())
        await tx.execute(sql`UPDATE workflow_rules SET position = ${index + 1}
          WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
    });
  }

  /** The newest runs of one rule. */
  runs(ctx: OrgContext, ruleId: string, limit = 50): Promise<AutomationRun[]> {
    return this.managed(ctx, async (tx) => {
      await this.row(tx, ctx, "workflow", ruleId);
      return this.log(tx, ctx, sql`rule_id = ${ruleId}`, limit);
    });
  }

  /** What followed the transitions of blueprints, the newest first. */
  blueprintRuns(ctx: OrgContext, limit = 50): Promise<AutomationRun[]> {
    return this.managed(ctx, (tx) => this.log(tx, ctx, sql`blueprint_id IS NOT NULL`, limit));
  }

  /** What the save buttons of wizards started; the caller checks who may customize modules. */
  wizardRuns(ctx: OrgContext, limit = 50): Promise<AutomationRun[]> {
    return withOrg(ctx, (tx) => this.log(tx, ctx, sql`wizard_id IS NOT NULL`, limit));
  }

  private async log(
    tx: Transaction,
    ctx: OrgContext,
    which: SQL,
    limit: number,
  ): Promise<AutomationRun[]> {
    const rows = rowsOf(
      await tx.execute(sql`SELECT * FROM automation_runs
        WHERE organization_id = ${ctx.orgId} AND ${which}
        ORDER BY created_at DESC, id DESC LIMIT ${Math.min(Math.max(limit, 1), 200)}`),
    );
    const started = await functionSteps(
      tx,
      ctx.orgId,
      rows.map((row) => String(row.id)),
    );
    return rows.map((row) => {
      const {
        snapshot: _s,
        scheduledId: _i,
        actorUserId: _a,
        rootId: _r,
        path: _p,
        ...run
      } = runRow(row);
      return {
        ...run,
        actions: run.actions.map((step, index) => ({
          ...step,
          ...started.get(`${run.id}:${index}`),
        })),
      };
    });
  }

  usage(ctx: OrgContext): Promise<Record<string, RuleUsage>> {
    return this.managed(ctx, async (tx) =>
      Object.fromEntries(
        rowsOf(
          await tx.execute(sql`SELECT rule_id, count(*) AS total,
              count(*) FILTER (WHERE status = 'failed') AS failed,
              count(*) FILTER (WHERE status = 'not_sent') AS not_sent,
              max(finished_at) AS last_run
            FROM automation_runs WHERE organization_id = ${ctx.orgId} AND rule_id IS NOT NULL
              AND status NOT IN ('scheduled', 'skipped') GROUP BY rule_id`),
        ).map((row) => [
          String(row.rule_id),
          {
            total: Number(row.total),
            failed: Number(row.failed),
            notSent: Number(row.not_sent),
            lastRunAt: row.last_run ? new Date(String(row.last_run)).toISOString() : null,
          },
        ]),
      ),
    );
  }

  webhooksEnabled(ctx: OrgContext): Promise<boolean> {
    return this.managed(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT webhooks_enabled FROM automation_settings
          WHERE organization_id = ${ctx.orgId}`),
      ).some((row) => row.webhooks_enabled === true),
    );
  }

  /** Sending data to other systems is the administrator's decision, not every rule manager's. */
  async setWebhooksEnabled(ctx: OrgContext, enabled: boolean): Promise<void> {
    await withOrg(ctx, async (tx) => {
      if (!(await isAdmin(tx, ctx))) throw new ForbiddenError();
      await tx.execute(sql`INSERT INTO automation_settings (organization_id, webhooks_enabled, updated_by)
        VALUES (${ctx.orgId}, ${enabled}, ${ctx.userId})
        ON CONFLICT (organization_id) DO UPDATE SET webhooks_enabled = excluded.webhooks_enabled,
          updated_by = excluded.updated_by, updated_at = now()`);
    });
  }
}

type FunctionAction = Extract<RuleAction, { kind: "function" }>;
const sameCall = (a: FunctionAction, b: FunctionAction) => {
  const text = ({ functionId, arguments: list }: FunctionAction) =>
    JSON.stringify([
      functionId,
      list.map(({ name, from }) => [
        name,
        from.kind,
        from.kind === "field" ? from.field : from.kind === "value" ? from.value : null,
      ]),
    ]);
  return text(a) === text(b);
};

const stale = () => new ConflictError("Somebody else changed this rule. Reload the page.");
