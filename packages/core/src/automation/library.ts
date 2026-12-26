import { sql } from "drizzle-orm";
import { assertSetupOpen, openSetups } from "../access/team-setup";
import { isAdmin, pgCode, type Row, requireProcessAdmin, rowsOf } from "../approvals/shared";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../errors";
import { EmailTemplateStore } from "../mail/templates";
import type { FieldDefinition } from "../records/contract";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { checkFunctions, checkTargets, checkTemplates, templateIds } from "./action-checks";
import {
  type ActionItem,
  type ActionPlace,
  type ActionUsage,
  type ActionUse,
  type AutomationRun,
  type InlineAction,
  type RuleAction,
  type RuleBranch,
  type RunAction,
  type SavedActionInput,
  type StoredAction,
  savedActionInputSchema,
} from "./model";
import { actionRow, runRow, workflowRow } from "./rows";
import { actionProblem, finish, parse } from "./validate";

export interface ListedAction extends StoredAction {
  uses: readonly ActionUse[];
  usage: ActionUsage;
}
/** One action that failed or was not sent, of a rule or of anything else that runs actions. */
export interface ActionFailure {
  runId: string;
  source: string;
  module: string;
  recordId: string;
  recordLabel: string;
  at: string;
  step: RunAction;
}
/** Who names saved actions outside the tables this file reads, by action id. */
export type OtherUses = (ctx: OrgContext) => Promise<ReadonlyMap<string, readonly ActionUse[]>>;

/** Days of runs that the usage numbers count. */
export const USAGE_DAYS = 90;
const FAILURES = 100;

const missing = () => new NotFoundError(errorText("savedActionNotFound", "Action not found."));
const stale = () =>
  new ConflictError(
    errorText("savedActionChanged", "Somebody else changed this in the meantime. Reload the page."),
  );

export const placeOf = <T extends Pick<RuleBranch, "actions" | "scheduled">>(
  branches: readonly T[],
  { branch, scheduled, index }: ActionPlace,
): ActionItem | undefined => {
  const part = scheduled === null ? branches[branch] : branches[branch]?.scheduled[scheduled];
  return part?.actions[index];
};

const everyPlace = (branches: readonly RuleBranch[]) =>
  branches.flatMap((part, branch) => [
    ...part.actions.map((action, index) => ({ action, place: { branch, scheduled: null, index } })),
    ...part.scheduled.flatMap(({ actions }, scheduled) =>
      actions.map((action, index) => ({ action, place: { branch, scheduled, index } })),
    ),
  ]);

const replaced = (
  branches: readonly RuleBranch[],
  change: (action: ActionItem, place: ActionPlace) => ActionItem,
): RuleBranch[] =>
  branches.map((part, branch) => ({
    ...part,
    actions: part.actions.map((action, index) =>
      change(action, { branch, scheduled: null, index }),
    ),
    scheduled: part.scheduled.map((block, scheduled) => ({
      ...block,
      actions: block.actions.map((action, index) => change(action, { branch, scheduled, index })),
    })),
  }));

const samePlace = (a: ActionPlace, b: ActionPlace) =>
  a.branch === b.branch && a.scheduled === b.scheduled && a.index === b.index;

/**
 * Actions kept by themselves (ADR 0038). Rules and blueprints name them; what they are is read
 * when a run starts. Every call checks the caller's profile.
 */
export class ActionLibrary {
  constructor(
    private readonly options: {
      fields: (ctx: OrgContext, module: string) => Promise<readonly FieldDefinition[]>;
      otherUses?: OtherUses;
    },
  ) {}

  private async managed<T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    try {
      return await withOrg(ctx, async (tx) => {
        await requireProcessAdmin(tx, ctx);
        return work(tx);
      });
    } catch (error) {
      if (pgCode(error) === "23505") throw new ValidationError({ name: ["taken"] });
      throw error;
    }
  }

  private async row(tx: Transaction, ctx: OrgContext, id: string): Promise<StoredAction> {
    const [row] = /^[0-9a-f-]{36}$/i.test(id)
      ? rowsOf(
          await tx.execute(sql`SELECT * FROM automation_actions
            WHERE organization_id = ${ctx.orgId} AND id = ${id} FOR UPDATE`),
        )
      : [];
    if (!row) throw missing();
    await assertSetupOpen(ctx, [String(row.module)], missing);
    return actionRow(row);
  }

  /** Rules and connected workflows by the saved actions they name. */
  private async tableUses(tx: Transaction, ctx: OrgContext): Promise<Map<string, ActionUse[]>> {
    const uses = new Map<string, ActionUse[]>();
    for (const row of rowsOf(
      await tx.execute(sql`SELECT DISTINCT 'workflow' AS kind, id, name,
          jsonb_path_query(branches, '$.**.actionId') #>> '{}' AS action_id
        FROM workflow_rules WHERE organization_id = ${ctx.orgId}
        UNION SELECT 'connected', id, name,
          jsonb_path_query(jsonb_build_array(published, draft), '$.**.actionId') #>> '{}'
        FROM connected_workflows WHERE organization_id = ${ctx.orgId}
        UNION SELECT 'approval', id, name,
          jsonb_path_query(rules, '$.**.actionId') #>> '{}'
        FROM approval_processes WHERE organization_id = ${ctx.orgId} AND deleted_at IS NULL
        ORDER BY name, id`),
    )) {
      const list = uses.get(String(row.action_id)) ?? [];
      list.push({
        kind: row.kind as ActionUse["kind"],
        id: String(row.id),
        name: String(row.name),
      });
      uses.set(String(row.action_id), list);
    }
    return uses;
  }

  private async usesOf(
    tx: Transaction,
    ctx: OrgContext,
    others: Awaited<ReturnType<OtherUses>>,
    id: string,
  ): Promise<ActionUse[]> {
    return [...((await this.tableUses(tx, ctx)).get(id) ?? []), ...(others.get(id) ?? [])];
  }

  private others(ctx: OrgContext): ReturnType<OtherUses> {
    return this.options.otherUses?.(ctx) ?? Promise.resolve(new Map());
  }

  async list(ctx: OrgContext): Promise<ListedAction[]> {
    const others = await this.others(ctx);
    return this.managed(ctx, async (tx) => {
      const uses = await this.tableUses(tx, ctx);
      const usage = new Map(
        rowsOf(
          await tx.execute(sql`SELECT step->'saved'->>'id' AS id, count(*) AS total,
              count(*) FILTER (WHERE step->>'state' = 'failed') AS failed,
              count(*) FILTER (WHERE step->>'state' = 'not_sent') AS not_sent,
              max(coalesce(r.finished_at, r.created_at)) AS last_run
            FROM automation_runs r CROSS JOIN LATERAL jsonb_array_elements(r.actions) AS step
            WHERE r.organization_id = ${ctx.orgId} AND step ? 'saved'
              AND r.created_at > now() - make_interval(days => ${USAGE_DAYS})
              AND step->>'state' IN ('done', 'failed', 'not_sent', 'started')
            GROUP BY 1`),
        ).map((row) => [
          String(row.id),
          {
            total: Number(row.total),
            failed: Number(row.failed),
            notSent: Number(row.not_sent),
            lastRunAt: new Date(String(row.last_run)).toISOString(),
          },
        ]),
      );
      const rows = rowsOf(
        await tx.execute(sql`SELECT * FROM automation_actions
          WHERE organization_id = ${ctx.orgId} ORDER BY updated_at DESC, id`),
      ).map(actionRow);
      return (await openSetups(ctx, rows)).map((action) => {
        return {
          ...action,
          uses: [...(uses.get(action.id) ?? []), ...(others.get(action.id) ?? [])],
          usage: usage.get(action.id) ?? { total: 0, failed: 0, notSent: 0, lastRunAt: null },
        };
      });
    });
  }

  /** Saved actions of a module by id, name and kind, for whoever builds something that uses them. */
  async choices(
    ctx: OrgContext,
    module: string,
  ): Promise<{ id: string; name: string; kind: RuleAction["kind"] }[]> {
    await assertSetupOpen(ctx, [module]);
    return this.managed(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT id, name, kind FROM automation_actions
          WHERE organization_id = ${ctx.orgId} AND module = ${module} ORDER BY lower(name), id`),
      ).map((row) => ({
        id: String(row.id),
        name: String(row.name),
        kind: row.kind as RuleAction["kind"],
      })),
    );
  }

  async get(ctx: OrgContext, id: string): Promise<StoredAction & { uses: ActionUse[] }> {
    const others = await this.others(ctx);
    return this.managed(ctx, async (tx) => ({
      ...(await this.row(tx, ctx, id)),
      uses: await this.usesOf(tx, ctx, others, id),
    }));
  }

  /** Creates an action, or replaces `id` when it still has `revision`; its kind never changes. */
  async save(
    ctx: OrgContext,
    raw: unknown,
    existing?: { id: string; revision: number },
  ): Promise<StoredAction> {
    const input = parse(savedActionInputSchema, raw);
    await assertSetupOpen(ctx, [input.module], () => new ValidationError({ module: ["invalid"] }));
    const fields = await this.options.fields(ctx, input.module).catch((error) => {
      if (error instanceof NotFoundError) throw new ValidationError({ module: ["invalid"] });
      throw error;
    });
    const problem = actionProblem(input.action, new Map(fields.map((f) => [f.apiName, f])));
    finish(problem ? { action: [problem] } : {});
    const own = templateIds([input.action]).size
      ? new Set((await new EmailTemplateStore(ctx).list()).map((template) => template.id))
      : new Set<string>();
    const others = existing ? await this.others(ctx) : new Map();
    return this.managed(ctx, async (tx) => {
      const current = existing && (await this.row(tx, ctx, existing.id));
      if (current && current.revision !== existing.revision) throw stale();
      if (current && current.action.kind !== input.action.kind)
        throw new ValidationError({ action: ["invalid"] });
      // Its users watch the old module; their records have none of the new one's fields.
      if (
        current &&
        current.module !== input.module &&
        (await this.usesOf(tx, ctx, others, current.id)).length
      )
        throw new ValidationError({ module: ["in_use"] });
      const before = current ? [current.action] : [];
      const placed = [{ action: input.action, at: "action" }];
      await checkTargets(tx, ctx, input.module, placed);
      await checkFunctions(tx, ctx, placed, before);
      const kept = templateIds(before);
      await checkTemplates(tx, ctx, input.module, placed, (id) => own.has(id) || kept.has(id));
      return this.store(tx, ctx, input, current?.id);
    });
  }

  private async store(
    tx: Transaction,
    ctx: OrgContext,
    { module, name, description, action }: SavedActionInput,
    id?: string,
  ): Promise<StoredAction> {
    const config = JSON.stringify(action);
    const [row] = rowsOf(
      await tx.execute(
        id
          ? sql`UPDATE automation_actions SET module = ${module}, name = ${name},
              description = ${description}, config = ${config}::jsonb, revision = revision + 1,
              updated_by = ${ctx.userId}, updated_at = now()
            WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING *`
          : sql`INSERT INTO automation_actions
              (organization_id, module, kind, name, description, config, created_by, updated_by)
            VALUES (${ctx.orgId}, ${module}, ${action.kind}, ${name}, ${description},
              ${config}::jsonb, ${ctx.userId}, ${ctx.userId}) RETURNING *`,
      ),
    );
    return actionRow(row as Row);
  }

  /** Deletes an action nothing names; the refusal says who does. */
  async remove(ctx: OrgContext, id: string): Promise<StoredAction> {
    const others = await this.others(ctx);
    return this.managed(ctx, async (tx) => {
      // The row lock makes a rule that is being saved with this action finish first.
      const action = await this.row(tx, ctx, id);
      const uses = await this.usesOf(tx, ctx, others, id);
      if (uses.length) throw inUse(uses);
      await tx.execute(sql`DELETE FROM automation_actions
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
      return action;
    });
  }

  /** Actions written inside workflow rules, which nothing else can use. */
  async inline(ctx: OrgContext): Promise<InlineAction[]> {
    const actions = await this.managed(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT * FROM workflow_rules
          WHERE organization_id = ${ctx.orgId} ORDER BY module, position, id`),
      )
        .map(workflowRow)
        .flatMap(({ id, name, revision, module, branches }) =>
          everyPlace(branches).flatMap(({ action, place }) =>
            action.kind === "saved"
              ? []
              : [{ rule: { id, name, revision }, module, place, action }],
          ),
        ),
    );
    return openSetups(ctx, actions);
  }

  /** Keeps an action of a rule by itself; the rule names it from then on and does the same. */
  extract(
    ctx: OrgContext,
    { rule, revision, place }: { rule: string; revision: number; place: ActionPlace },
    head: { name: string; description: string },
  ): Promise<{ action: StoredAction; rule: { id: string; name: string } }> {
    return this.managed(ctx, async (tx) => {
      const [row] = rowsOf(
        await tx.execute(sql`SELECT * FROM workflow_rules
          WHERE organization_id = ${ctx.orgId} AND id::text = ${rule} FOR UPDATE`),
      );
      const current = row && workflowRow(row);
      await assertSetupOpen(ctx, [current?.module], stale);
      if (!current || current.revision !== revision) throw stale();
      const action = placeOf(current.branches, place);
      if (!action || action.kind === "saved") throw stale();
      if ((action.kind === "function" || action.kind === "circuit") && !(await isAdmin(tx, ctx)))
        throw new ForbiddenError();
      const saved = await this.store(
        tx,
        ctx,
        // The stored action goes over as it is, also when its field or template is gone since.
        parse(savedActionInputSchema, { module: current.module, ...head, action }),
      );
      await this.rewrite(
        tx,
        ctx,
        current.id,
        replaced(current.branches, (old, at) =>
          samePlace(at, place) ? { kind: "saved", actionId: saved.id } : old,
        ),
      );
      return { action: saved, rule: { id: current.id, name: current.name } };
    });
  }

  /** The way back: every rule gets its own copy again, and the saved action is deleted. */
  async release(
    ctx: OrgContext,
    id: string,
  ): Promise<{ action: StoredAction; rules: { id: string; name: string }[] }> {
    const others = await this.others(ctx);
    return this.managed(ctx, async (tx) => {
      const action = await this.row(tx, ctx, id);
      const foreign = (await this.usesOf(tx, ctx, others, id)).filter(
        ({ kind }) => kind !== "workflow",
      );
      if (foreign.length) throw inUse(foreign);
      const rules = rowsOf(
        await tx.execute(sql`SELECT * FROM workflow_rules WHERE organization_id = ${ctx.orgId}
          AND jsonb_path_exists(branches, '$.**.actionId ? (@ == $id)',
            jsonb_build_object('id', ${id}::text)) ORDER BY id FOR UPDATE`),
      ).map(workflowRow);
      for (const rule of rules)
        await this.rewrite(
          tx,
          ctx,
          rule.id,
          replaced(rule.branches, (old) =>
            old.kind === "saved" && old.actionId === id ? action.action : old,
          ),
        );
      await tx.execute(sql`DELETE FROM automation_actions
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
      return { action, rules: rules.map(({ id: rule, name }) => ({ id: rule, name })) };
    });
  }

  /** `updated_by` stays: a rule started by the system acts for whoever last decided about it. */
  private async rewrite(tx: Transaction, ctx: OrgContext, id: string, branches: RuleBranch[]) {
    await tx.execute(sql`UPDATE workflow_rules SET branches = ${JSON.stringify(branches)}::jsonb,
        revision = revision + 1, updated_at = now()
      WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
  }

  /** The newest actions that failed or were not sent, whoever started them. */
  async failures(ctx: OrgContext): Promise<ActionFailure[]> {
    const failed = await this.managed(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT * FROM automation_runs
          WHERE organization_id = ${ctx.orgId} AND status IN ('failed', 'not_sent')
          ORDER BY created_at DESC LIMIT ${FAILURES}`),
      )
        .map((row): AutomationRun => runRow(row))
        .flatMap((run) =>
          run.actions
            .filter(({ state }) => state === "failed" || state === "not_sent")
            .map((step) => ({
              runId: run.id,
              source: run.ruleName,
              module: run.module,
              recordId: run.recordId,
              recordLabel: run.recordLabel,
              at: run.finishedAt ?? run.createdAt,
              step,
            })),
        ),
    );
    return openSetups(ctx, failed);
  }
}

const inUse = (uses: readonly ActionUse[]) =>
  new ConflictError(
    errorText("savedActionInUse", `This action is still used by: ${namesOf(uses)}.`, {
      names: namesOf(uses),
    }),
  );
const namesOf = (uses: readonly ActionUse[]) => uses.map(({ name }) => name).join(", ");

/** What a run does: saved actions as they are now, the others as the rule holds them. */
export async function resolveActions(
  tx: Transaction,
  orgId: string,
  items: readonly RunAction["action"][],
): Promise<RunAction[]> {
  const ids = items.flatMap((item) => (item.kind === "saved" ? [item.actionId] : []));
  const saved = new Map(
    ids.length
      ? rowsOf(
          await tx.execute(sql`SELECT * FROM automation_actions WHERE organization_id = ${orgId}
            AND id::text IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`),
        ).map((row) => [String(row.id), actionRow(row)])
      : [],
  );
  return items.map((item): RunAction => {
    if (item.kind !== "saved") return { action: item, state: "pending" };
    const found = saved.get(item.actionId);
    return found
      ? { action: found.action, saved: { id: found.id, name: found.name }, state: "pending" }
      : { action: item, state: "failed", reason: "action_gone" };
  });
}
