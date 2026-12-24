import { sql } from "drizzle-orm";
import { iso, isUuid, pgCode, type Row, rowsOf } from "../approvals/shared";
import { ConflictError, errorText, NotFoundError, ValidationError } from "../errors";
import { functionsNaming, type NamedBy, namedBy } from "../functions/naming";
import { parseInput, requireFunctionAdmin, stale } from "../functions/service";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import {
  storedValue,
  typedValue,
  VARIABLE_LIMITS,
  type Variable,
  type VariableGroup,
  type VariableGroupInput,
  type VariableType,
  variableChangeSchema,
  variableGroupInputSchema,
  variableInputSchema,
} from "./model";

// Variables may hold access keys, so only administrators see or change them (ADR 0035). Two doors
// stand beside that: the code of a function, which an administrator wrote, and e-mail templates,
// for variables an administrator opened to them.

const variableRow = (row: Row): Variable => ({
  id: String(row.id),
  groupId: String(row.group_id),
  name: String(row.name),
  apiName: String(row.api_name),
  description: String(row.description),
  type: row.type as VariableType,
  value: row.value === null ? null : String(row.value),
  inTemplates: row.in_templates === true,
  revision: Number(row.revision),
  updatedAt: iso(row.updated_at),
  updatedBy: String(row.updated_by),
});
const groupRow = (row: Row): Omit<VariableGroup, "variables"> => ({
  id: String(row.id),
  name: String(row.name),
  apiName: String(row.api_name),
  description: String(row.description),
  isDefault: row.is_default === true,
  revision: Number(row.revision),
});

async function managed<T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
  await requireFunctionAdmin(ctx);
  try {
    return await withOrg(ctx, work);
  } catch (error) {
    if (pgCode(error) === "23505") throw new ValidationError({ apiName: ["taken"] });
    throw error;
  }
}

const notFound = () => new NotFoundError(errorText("variableNotFound", "Variable not found."));
const groupNotFound = () =>
  new NotFoundError(errorText("variableGroupNotFound", "Variable group not found."));

const checkedValue = (type: VariableType, raw: unknown, place = "value"): string | null => {
  const value = storedValue(type, raw);
  if (value === undefined) throw new ValidationError({ [place]: ["type"] });
  return value === null ? null : value.replaceAll("\0", "");
};

/** The groups of the organization; the first use makes the default one. */
export async function ensureDefaultGroup(tx: Transaction, orgId: string): Promise<void> {
  await tx.execute(sql`INSERT INTO variable_groups (organization_id, name, api_name, is_default)
    SELECT ${orgId}, 'General', 'General', true WHERE NOT EXISTS (
      SELECT 1 FROM variable_groups WHERE organization_id = ${orgId} AND is_default)
    ON CONFLICT DO NOTHING`);
}

/** All groups with their variables, the default one first. */
export function listVariables(ctx: OrgContext): Promise<VariableGroup[]> {
  return managed(ctx, async (tx) => {
    await ensureDefaultGroup(tx, ctx.orgId);
    const groups = rowsOf(
      await tx.execute(sql`SELECT * FROM variable_groups WHERE organization_id = ${ctx.orgId}
        ORDER BY is_default DESC, created_at, id`),
    ).map((row): VariableGroup => ({ ...groupRow(row), variables: [] }));
    const byId = new Map(groups.map((group) => [group.id, group]));
    for (const row of rowsOf(
      await tx.execute(sql`SELECT * FROM variables WHERE organization_id = ${ctx.orgId}
        ORDER BY created_at, id`),
    )) {
      const variable = variableRow(row);
      byId.get(variable.groupId)?.variables.push(variable);
    }
    return groups;
  });
}

/** One variable by id or API name. */
export function getVariable(ctx: OrgContext, key: string): Promise<Variable> {
  return managed(ctx, async (tx) => variableRow(await variableOf(tx, ctx.orgId, key)));
}

async function variableOf(tx: Transaction, orgId: string, key: string, lock = sql``): Promise<Row> {
  const [row] = rowsOf(
    await tx.execute(sql`SELECT * FROM variables WHERE organization_id = ${orgId}
      AND ${isUuid(key) ? sql`id = ${key}` : sql`lower(api_name) = lower(${key})`} ${lock}`),
  );
  if (!row) throw notFound();
  return row;
}

export async function createVariable(ctx: OrgContext, raw: unknown): Promise<Variable> {
  const input = parseInput(variableInputSchema, raw);
  const value = checkedValue(input.type, input.value);
  return managed(ctx, async (tx) => {
    // The lock on the group makes two people who save at once count one after the other.
    const [group] = rowsOf(
      await tx.execute(sql`SELECT id FROM variable_groups WHERE organization_id = ${ctx.orgId}
        AND id = ${input.groupId} FOR UPDATE`),
    );
    if (!group) throw groupNotFound();
    const [count] = rowsOf(
      await tx.execute(sql`SELECT count(*)::int AS count FROM variables
        WHERE organization_id = ${ctx.orgId} AND group_id = ${input.groupId}`),
    );
    if (Number(count?.count) >= VARIABLE_LIMITS.perGroup)
      throw new ConflictError(
        errorText(
          "variableLimit",
          `A group holds ${VARIABLE_LIMITS.perGroup} variables at most. Choose another group.`,
          { max: VARIABLE_LIMITS.perGroup },
        ),
      );
    const [row] = rowsOf(
      await tx.execute(sql`INSERT INTO variables (organization_id, group_id, name, api_name,
          description, type, value, in_templates, created_by, updated_by)
        VALUES (${ctx.orgId}, ${input.groupId}, ${input.name}, ${input.apiName},
          ${input.description}, ${input.type}, ${value}, ${input.inTemplates}, ${ctx.userId},
          ${ctx.userId}) RETURNING *`),
    );
    return variableRow(row as Row);
  });
}

/** Changes everything but the type and the group, which stay as they were made. */
export async function updateVariable(
  ctx: OrgContext,
  key: string,
  raw: unknown,
  revision?: number,
): Promise<Variable> {
  const input = parseInput(variableChangeSchema, raw);
  return managed(ctx, async (tx) => {
    const current = variableRow(await variableOf(tx, ctx.orgId, key, sql`FOR UPDATE`));
    if (revision !== undefined && current.revision !== revision) throw stale();
    const [row] = rowsOf(
      await tx.execute(sql`UPDATE variables SET name = ${input.name}, api_name = ${input.apiName},
          description = ${input.description}, in_templates = ${input.inTemplates},
          value = ${checkedValue(current.type, input.value)}, revision = revision + 1,
          updated_by = ${ctx.userId}, updated_at = now()
        WHERE organization_id = ${ctx.orgId} AND id = ${current.id} RETURNING *`),
    );
    return variableRow(row as Row);
  });
}

/** Changes the values of several variables, all or none; answers those that changed. */
export async function setVariableValues(
  ctx: OrgContext,
  changes: readonly { key: string; value: unknown; revision?: number }[],
): Promise<Variable[]> {
  return managed(ctx, async (tx) => {
    const saved: Variable[] = [];
    const problems: Record<string, string[]> = {};
    for (const { key, value: raw, revision } of [...changes].sort((a, b) =>
      a.key < b.key ? -1 : 1,
    )) {
      const current = variableRow(await variableOf(tx, ctx.orgId, key, sql`FOR UPDATE`));
      const value = storedValue(current.type, raw);
      if (value === undefined) {
        problems[current.apiName] = ["type"];
        continue;
      }
      if (value === current.value) continue;
      if (revision !== undefined && current.revision !== revision) throw stale();
      const [row] = rowsOf(
        await tx.execute(sql`UPDATE variables SET value = ${value?.replaceAll("\0", "") ?? null},
            revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
          WHERE organization_id = ${ctx.orgId} AND id = ${current.id} RETURNING *`),
      );
      saved.push(variableRow(row as Row));
    }
    if (Object.keys(problems).length) throw new ValidationError(problems);
    return saved;
  });
}

export async function deleteVariable(ctx: OrgContext, key: string): Promise<Variable> {
  return managed(ctx, async (tx) => {
    const gone = variableRow(await variableOf(tx, ctx.orgId, key, sql`FOR UPDATE`));
    await tx.execute(
      sql`DELETE FROM variables WHERE organization_id = ${ctx.orgId} AND id = ${gone.id}`,
    );
    return gone;
  });
}

export async function createVariableGroup(
  ctx: OrgContext,
  raw: unknown,
): Promise<Omit<VariableGroup, "variables">> {
  const input: VariableGroupInput = parseInput(variableGroupInputSchema, raw);
  return managed(ctx, async (tx) => {
    await ensureDefaultGroup(tx, ctx.orgId);
    await tx.execute(sql`SELECT 1 FROM variable_groups WHERE organization_id = ${ctx.orgId}
      AND is_default FOR UPDATE`);
    const [count] = rowsOf(
      await tx.execute(sql`SELECT count(*)::int AS count FROM variable_groups
        WHERE organization_id = ${ctx.orgId} AND NOT is_default`),
    );
    if (Number(count?.count) >= VARIABLE_LIMITS.groups)
      throw new ConflictError(
        errorText(
          "variableGroupLimit",
          `You can add ${VARIABLE_LIMITS.groups} groups at most to the default one.`,
          { max: VARIABLE_LIMITS.groups },
        ),
      );
    const [row] = rowsOf(
      await tx.execute(sql`INSERT INTO variable_groups (organization_id, name, api_name, description)
        VALUES (${ctx.orgId}, ${input.name}, ${input.apiName}, ${input.description}) RETURNING *`),
    );
    return groupRow(row as Row);
  });
}

async function groupOf(tx: Transaction, orgId: string, id: string) {
  const [row] = isUuid(id)
    ? rowsOf(
        await tx.execute(sql`SELECT * FROM variable_groups WHERE organization_id = ${orgId}
          AND id = ${id} FOR UPDATE`),
      )
    : [];
  if (!row) throw groupNotFound();
  return groupRow(row);
}

export async function updateVariableGroup(
  ctx: OrgContext,
  id: string,
  raw: unknown,
  revision: number,
): Promise<Omit<VariableGroup, "variables">> {
  const input: VariableGroupInput = parseInput(variableGroupInputSchema, raw);
  return managed(ctx, async (tx) => {
    if ((await groupOf(tx, ctx.orgId, id)).revision !== revision) throw stale();
    const [row] = rowsOf(
      await tx.execute(sql`UPDATE variable_groups SET name = ${input.name},
          api_name = ${input.apiName}, description = ${input.description}, revision = revision + 1
        WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING *`),
    );
    return groupRow(row as Row);
  });
}

/** Removes an empty group; the default one stays. */
export async function deleteVariableGroup(
  ctx: OrgContext,
  id: string,
): Promise<Omit<VariableGroup, "variables">> {
  return managed(ctx, async (tx) => {
    const group = await groupOf(tx, ctx.orgId, id);
    const [used] = rowsOf(
      await tx.execute(sql`SELECT 1 FROM variables WHERE organization_id = ${ctx.orgId}
        AND group_id = ${id} LIMIT 1`),
    );
    if (group.isDefault || used)
      throw new ConflictError(
        errorText("variableGroupInUse", "Delete the variables of this group first."),
      );
    await tx.execute(
      sql`DELETE FROM variable_groups WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
    );
    return group;
  });
}

/** What names the variable: a warning before it is renamed or deleted, read from their texts. */
export function variableUses(ctx: OrgContext, key: string): Promise<NamedBy[]> {
  return managed(ctx, async (tx) => {
    const { api_name: name } = await variableOf(tx, ctx.orgId, key);
    return namedBy(
      tx,
      sql`${functionsNaming(ctx.orgId, String(name))}
        UNION ALL SELECT 'template', id, name FROM email_templates
          WHERE organization_id = ${ctx.orgId}
            AND strpos(subject || ' ' || body_html, ${`\${Variables.${name}}`}) > 0
        UNION ALL SELECT 'template', id, name FROM inventory_templates
          WHERE organization_id = ${ctx.orgId}
            AND strpos(definition::text, ${`Variables.${name}`}) > 0
        ORDER BY 1, 3`,
    );
  });
}

/** The value for the code of a function; whoever presses its button need not be an administrator. */
export async function variableForCode(
  ctx: OrgContext,
  name: string,
): Promise<string | number | boolean | null> {
  return typedValue(variableRow(await withOrg(ctx, (tx) => variableOf(tx, ctx.orgId, name))));
}

/** Variables open to e-mail templates. With `names` also their values, without none. */
export function templateVariables(
  ctx: OrgContext,
  names?: readonly string[],
): Promise<Pick<Variable, "name" | "apiName" | "type" | "value">[]> {
  if (names && !names.length) return Promise.resolve([]);
  return withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`SELECT name, api_name, type, ${names ? sql`value` : sql`NULL AS value`}
        FROM variables WHERE organization_id = ${ctx.orgId} AND in_templates
        ORDER BY lower(name), id`),
    )
      .map((row) => ({
        name: String(row.name),
        apiName: String(row.api_name),
        type: row.type as VariableType,
        value: row.value === null ? null : String(row.value),
      }))
      .filter(({ apiName }) => !names || names.includes(apiName)),
  );
}
