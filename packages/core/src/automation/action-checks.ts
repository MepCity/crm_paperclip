import { sql } from "drizzle-orm";
import { isAdmin, isUuid, rowsOf } from "../approvals/shared";
import { ValidationError } from "../errors";
import { type FunctionArgument, fitsArgument } from "../functions/model";
import type { OrgContext, Transaction } from "../tenancy/types";
import type { ActionItem, RuleAction } from "./model";

/** An action and the place an error about it is reported at. */
export interface PlacedAction {
  action: ActionItem;
  at: string;
}

type FunctionAction = Extract<RuleAction, { kind: "function" }>;
export const sameFunctionCall = (a: FunctionAction, b: FunctionAction) => {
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

/** An assignment rule named by an action must exist for the same module. */
export async function checkTargets(
  tx: Transaction,
  ctx: OrgContext,
  module: string,
  actions: readonly PlacedAction[],
): Promise<void> {
  for (const { action, at } of actions) {
    if (action.kind !== "assign_owner" || action.to.kind !== "rule") continue;
    const [target] = isUuid(action.to.id)
      ? rowsOf(
          await tx.execute(sql`SELECT module FROM assignment_rules
            WHERE organization_id = ${ctx.orgId} AND id = ${action.to.id} FOR UPDATE`),
        )
      : [];
    if (target?.module !== module) throw new ValidationError({ [at]: ["assignment_rule"] });
  }
}

/**
 * Only administrators choose what a function runs for, and it then has their rights. An action
 * that stays as it was keeps its person, whoever saves the rest. Sets `runAs`. The same goes for
 * circuits, which belong to whoever published them.
 */
export async function checkFunctions(
  tx: Transaction,
  ctx: OrgContext,
  actions: readonly PlacedAction[],
  before: readonly ActionItem[],
): Promise<void> {
  const circuits = actions.flatMap(({ action, at }) =>
    action.kind === "circuit" ? [{ id: action.circuitId, at }] : [],
  );
  const known = new Set(
    before.flatMap((action) => (action.kind === "circuit" ? [action.circuitId] : [])),
  );
  for (const { id, at } of circuits) {
    if (known.has(id)) continue;
    // It runs in the name of whoever published it, so not everybody may start one.
    if (!(await isAdmin(tx, ctx))) throw new ValidationError({ [at]: ["circuit_admin"] });
    const [row] = rowsOf(
      await tx.execute(sql`SELECT published IS NOT NULL AS published FROM circuits
        WHERE organization_id = ${ctx.orgId} AND id = ${id} FOR KEY SHARE`),
    );
    if (row?.published !== true) throw new ValidationError({ [at]: ["circuit"] });
  }
  const all = actions.flatMap(({ action, at }) =>
    action.kind === "function" ? [{ action, at }] : [],
  );
  if (!all.length) return;
  const old = before.flatMap((action) => (action.kind === "function" ? [action] : []));
  const admin = await isAdmin(tx, ctx);
  for (const { action, at } of all) {
    const kept = old.find((other) => sameFunctionCall(other, action));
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

export const templateIds = (actions: readonly ActionItem[]): ReadonlySet<string> =>
  new Set(
    actions.flatMap((action) =>
      action.kind === "email" && action.templateId ? [action.templateId.toLowerCase()] : [],
    ),
  );

/** An email can use an active template of the same module that `usable` accepts. */
export async function checkTemplates(
  tx: Transaction,
  ctx: OrgContext,
  module: string,
  actions: readonly PlacedAction[],
  usable: (id: string) => boolean,
): Promise<void> {
  if (!templateIds(actions.map(({ action }) => action)).size) return;
  const active = new Set(
    rowsOf(
      await tx.execute(sql`SELECT id FROM email_templates
        WHERE organization_id = ${ctx.orgId} AND module = ${module} AND status = 'active'`),
    ).map((row) => String(row.id)),
  );
  for (const { action, at } of actions)
    for (const id of templateIds([action]))
      if (!active.has(id) || !usable(id)) throw new ValidationError({ [at]: ["email_template"] });
}

/**
 * Saved actions must exist for the module and be of an allowed kind. The rows stay locked until
 * the user is stored, so a deletion at the same time waits and then finds it. A function acts with
 * an administrator's rights: only administrators bring one in.
 */
export async function checkSaved(
  tx: Transaction,
  ctx: OrgContext,
  module: string,
  actions: readonly (PlacedAction & { only?: readonly RuleAction["kind"][] })[],
  before: readonly ActionItem[],
): Promise<void> {
  const kept = new Set(
    before.flatMap((action) => (action.kind === "saved" ? [action.actionId] : [])),
  );
  let admin: boolean | undefined;
  for (const { action, at, only } of actions) {
    if (action.kind !== "saved") continue;
    const [row] = rowsOf(
      await tx.execute(sql`SELECT module, kind FROM automation_actions
        WHERE organization_id = ${ctx.orgId} AND id = ${action.actionId} FOR KEY SHARE`),
    );
    if (row?.module !== module) throw new ValidationError({ [at]: ["saved_action"] });
    const kind = row.kind as RuleAction["kind"];
    if (only && !only.includes(kind)) throw new ValidationError({ [at]: ["saved_kind"] });
    if ((kind !== "function" && kind !== "circuit") || kept.has(action.actionId)) continue;
    admin ??= await isAdmin(tx, ctx);
    if (!admin)
      throw new ValidationError({
        [at]: [kind === "circuit" ? "circuit_admin" : "function_admin"],
      });
  }
}
