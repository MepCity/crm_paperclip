import { schema } from "@crm/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { bumpAccessVersion } from "../access/seed";
import { isAdmin, iso, isUuid, pgCode, rowsOf } from "../approvals/shared";
import type { AuditAction } from "../audit-log/model";
import { recordSettingChanges } from "../audit-log/record-settings";
import { ConflictError, errorText, ForbiddenError, NotFoundError, parseInput } from "../errors";
import { assertNotSandbox, type OrgContext, withOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";
import { isAddressAllowed } from "./addresses";
import { rulesInTransaction } from "./effective";
import {
  type Assignee,
  type AssigneeKind,
  POLICY_LIMITS,
  type PolicyInput,
  type PolicyRules,
  policyInputSchema,
  policyRulesSchema,
  type SecurityPolicy,
} from "./model";

/** The default policy has a fixed place and no stored name; pages show their own words for it. */
export const DEFAULT_POLICY = "default";

const missing = () => new NotFoundError(errorText("policyNotFound", "Policy not found."));

async function assertAdministrator(tx: Transaction, ctx: OrgContext): Promise<void> {
  // Stronger than managing users: these rules decide who gets in at all, administrators included.
  if (!(await isAdmin(tx, ctx)))
    throw new ForbiddenError(
      errorText("policyAdministratorsOnly", "Only administrators can change security policies."),
    );
}

async function read(tx: Transaction, ctx: OrgContext): Promise<SecurityPolicy[]> {
  const rows = rowsOf(
    await tx.execute(sql`
      SELECT p.*, u.name AS updated_by_name FROM security_policies p
      LEFT JOIN users u ON u.id = p.updated_by
      WHERE p.organization_id = ${ctx.orgId} ORDER BY p.position ASC NULLS LAST`),
  );
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    description: String(row.description),
    position: row.position === null ? null : Number(row.position),
    assignees: row.assignees as Assignee[],
    rules: row.rules as PolicyRules,
    updatedAt: iso(row.updated_at),
    updatedByName: row.updated_by_name ? String(row.updated_by_name) : null,
  }));
}

/** Every policy in the order they are asked; the default one is last, once somebody saved it. */
export async function listSecurityPolicies(ctx: OrgContext): Promise<SecurityPolicy[]> {
  return withOrg(ctx, async (tx) => {
    await assertAdministrator(tx, ctx);
    return read(tx, ctx);
  });
}

async function assertAssigneesExist(tx: Transaction, ctx: OrgContext, assignees: Assignee[]) {
  const ids = (...kinds: AssigneeKind[]) => [
    ...new Set(assignees.filter(({ kind }) => kinds.includes(kind)).map(({ id }) => id)),
  ];
  const known = async (wanted: string[], find: (ids: string[]) => Promise<unknown[]>) =>
    wanted.length === 0 || (await find(wanted)).length === wanted.length;
  const { memberships, accessRoles, accessGroups } = schema;
  const ok =
    (await known(ids("user"), (some) =>
      tx
        .select({ id: memberships.userId })
        .from(memberships)
        .where(and(eq(memberships.organizationId, ctx.orgId), inArray(memberships.userId, some))),
    )) &&
    (await known(ids("role", "role_and_subordinates"), (some) =>
      tx
        .select({ id: accessRoles.id })
        .from(accessRoles)
        .where(and(eq(accessRoles.organizationId, ctx.orgId), inArray(accessRoles.id, some))),
    )) &&
    (await known(ids("group"), (some) =>
      tx
        .select({ id: accessGroups.id })
        .from(accessGroups)
        .where(and(eq(accessGroups.organizationId, ctx.orgId), inArray(accessGroups.id, some))),
    ));
  if (!ok)
    throw new ConflictError(
      errorText("policyAssigneeGone", "A chosen user, role or group no longer exists."),
    );
}

/**
 * Runs a change of the policies. It is taken back when the person making it could not open the
 * organization with their next request, because then nobody might be able to undo it.
 */
async function change<T>(
  ctx: OrgContext,
  address: string | null,
  work: (
    tx: Transaction,
  ) => Promise<{ result: T; action: AuditAction; id?: string; name?: string }>,
): Promise<T> {
  await assertNotSandbox(ctx.orgId);
  try {
    return await withOrg(ctx, async (tx) => {
      const [org] = await tx
        .select({ id: schema.organizations.id })
        .from(schema.organizations)
        .where(eq(schema.organizations.id, ctx.orgId))
        .for("no key update");
      if (!org) throw new NotFoundError();
      await assertAdministrator(tx, ctx);
      const { result, action, id, name } = await work(tx);
      const { addresses } = await rulesInTransaction(tx, ctx.orgId, ctx.userId);
      if (addresses?.length && !isAddressAllowed(address, addresses))
        throw new ConflictError(
          errorText(
            "policyLocksYouOut",
            "This would lock you out: your present address, {address}, is not in the list.",
            { address: address ?? "?" },
          ),
        );
      await tx.execute(sql`
        UPDATE organizations SET security_rules = EXISTS (
          SELECT 1 FROM security_policies
          WHERE organization_id = ${ctx.orgId} AND rules <> '{}'::jsonb)
        WHERE id = ${ctx.orgId}`);
      await bumpAccessVersion(tx, ctx.orgId);
      await recordSettingChanges(ctx, [
        { area: "security_policies", action, targetId: id, targetName: name },
      ]);
      return result;
    });
  } catch (error) {
    if (pgCode(error) === "23505")
      throw new ConflictError(errorText("policyNameTaken", "A policy with this name exists."));
    throw error;
  }
}

function assertAddressKnown(rules: PolicyRules, address: string | null) {
  if (rules.addresses?.length && address === null)
    throw new ConflictError(
      errorText(
        "policyAddressUnknown",
        "This server does not know from which address people come, so addresses cannot be limited. It has to run behind a trusted proxy (TRUST_PROXY).",
      ),
    );
}

/** Creates a policy after the others, or changes one. `address` is the caller's present one. */
export async function saveSecurityPolicy(
  ctx: OrgContext,
  id: string | null,
  input: PolicyInput,
  address: string | null,
): Promise<string> {
  const values = parseInput(policyInputSchema, input);
  if (id !== null && !isUuid(id)) throw missing();
  assertAddressKnown(values.rules, address);
  return change(ctx, address, async (tx) => {
    await assertAssigneesExist(tx, ctx, values.assignees);
    const content = sql`name = ${values.name}, description = ${values.description},
      assignees = ${JSON.stringify(values.assignees)}::jsonb,
      rules = ${JSON.stringify(values.rules)}::jsonb, updated_at = now(), updated_by = ${ctx.userId}`;
    if (id !== null) {
      const updated = rowsOf(
        await tx.execute(sql`UPDATE security_policies SET ${content}
          WHERE organization_id = ${ctx.orgId} AND id = ${id} AND position IS NOT NULL
          RETURNING id`),
      );
      if (!updated.length) throw missing();
      return { result: id, action: "updated", id, name: values.name };
    }
    const count = (await read(tx, ctx)).filter(({ position }) => position !== null).length;
    if (count >= POLICY_LIMITS.policies)
      throw new ConflictError(
        errorText("policyTooMany", "There can be at most {count} policies.", {
          count: POLICY_LIMITS.policies,
        }),
      );
    const [row] = rowsOf(
      await tx.execute(sql`
        INSERT INTO security_policies
          (organization_id, name, description, position, assignees, rules, created_by, updated_by)
        SELECT ${ctx.orgId}, ${values.name}, ${values.description},
          coalesce(max(position), 0) + 1, ${JSON.stringify(values.assignees)}::jsonb,
          ${JSON.stringify(values.rules)}::jsonb, ${ctx.userId}, ${ctx.userId}
        FROM security_policies WHERE organization_id = ${ctx.orgId}
        RETURNING id`),
    );
    const created = String(row?.id);
    return { result: created, action: "created", id: created, name: values.name };
  });
}

/** The policy for everybody whom no other one decides about. */
export async function saveDefaultPolicy(
  ctx: OrgContext,
  input: PolicyRules,
  address: string | null,
): Promise<void> {
  const rules = parseInput(policyRulesSchema, input);
  assertAddressKnown(rules, address);
  await change(ctx, address, async (tx) => {
    await tx.execute(sql`
      INSERT INTO security_policies (organization_id, name, position, rules, created_by, updated_by)
      VALUES (${ctx.orgId}, ${DEFAULT_POLICY}, NULL, ${JSON.stringify(rules)}::jsonb,
        ${ctx.userId}, ${ctx.userId})
      ON CONFLICT (organization_id) WHERE position IS NULL
      DO UPDATE SET rules = excluded.rules, updated_at = now(), updated_by = excluded.updated_by`);
    return { result: undefined, action: "updated", id: DEFAULT_POLICY };
  });
}

export async function deleteSecurityPolicy(
  ctx: OrgContext,
  id: string,
  address: string | null,
): Promise<void> {
  if (!isUuid(id)) throw missing();
  await change(ctx, address, async (tx) => {
    const [row] = rowsOf(
      await tx.execute(sql`DELETE FROM security_policies
        WHERE organization_id = ${ctx.orgId} AND id = ${id} AND position IS NOT NULL
        RETURNING name`),
    );
    if (!row) throw missing();
    return { result: undefined, action: "deleted", id, name: String(row.name) };
  });
}

/** Puts the policies into this order; `ids` has to name every one but the default. */
export async function orderSecurityPolicies(
  ctx: OrgContext,
  ids: readonly string[],
  address: string | null,
): Promise<void> {
  await change(ctx, address, async (tx) => {
    const known = (await read(tx, ctx)).filter(({ position }) => position !== null);
    if (ids.length !== known.length || !known.every(({ id }) => ids.includes(id)))
      throw new ConflictError(
        errorText("policiesChanged", "The policies were changed meanwhile. Load the page again."),
      );
    for (const [index, id] of ids.entries())
      await tx.execute(sql`UPDATE security_policies SET position = ${index + 1}
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
    return { result: undefined, action: "reordered" };
  });
}
