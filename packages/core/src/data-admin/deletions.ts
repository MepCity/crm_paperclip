import { sql } from "drizzle-orm";
import { closedSetups } from "../access/team-setup";
import { type OrgContext, withOrg } from "../tenancy";
import type { AdminTool } from "./unused";

export interface AdminToolDeletion {
  id: string;
  occurredAt: string;
  actorId: string;
  tool: AdminTool;
  module: string | null;
  name: string;
}
export const DELETIONS_SHOWN = 200;

export async function noteDeletions(
  ctx: OrgContext,
  tool: AdminTool,
  items: readonly { name: string; module: string | null }[],
): Promise<void> {
  if (!items.length) return;
  await withOrg(ctx, (tx) =>
    tx.execute(sql`
      INSERT INTO admin_tool_deletions (organization_id, actor_id, tool, module, name)
      SELECT ${ctx.orgId}, ${ctx.userId}, ${tool}, i.module, left(i.name, 300)
      FROM jsonb_to_recordset(${JSON.stringify(items)}::jsonb) AS i(name text, module text)`),
  );
}

/** Newest first; `from` and `before` are instants. Names nothing of a closed team module. */
export async function listDeletions(
  ctx: OrgContext,
  query: { tools: readonly AdminTool[]; from?: Date | null; before?: Date | null },
): Promise<AdminToolDeletion[]> {
  if (!query.tools.length) return [];
  const closed = JSON.stringify([...(await closedSetups(ctx))]);
  return withOrg(ctx, async (tx) => {
    const { rows } = await tx.execute(sql`
      SELECT id, occurred_at, actor_id, tool, module, name FROM admin_tool_deletions
      WHERE organization_id = ${ctx.orgId}
        AND tool IN (${sql.join(
          query.tools.map((tool) => sql`${tool}`),
          sql`, `,
        )})
        AND (module IS NULL OR NOT ${closed}::jsonb ? module)
        ${query.from ? sql`AND occurred_at >= ${query.from.toISOString()}::timestamptz` : sql``}
        ${query.before ? sql`AND occurred_at < ${query.before.toISOString()}::timestamptz` : sql``}
      ORDER BY occurred_at DESC, id DESC LIMIT ${DELETIONS_SHOWN}`);
    return rows.map((row) => ({
      id: String(row.id),
      occurredAt: new Date(String(row.occurred_at)).toISOString(),
      actorId: String(row.actor_id),
      tool: row.tool as AdminTool,
      module: row.module === null ? null : String(row.module),
      name: String(row.name),
    }));
  });
}
