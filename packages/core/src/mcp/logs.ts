import { sql } from "drizzle-orm";
import { z } from "zod";
import { getAccessSnapshot } from "../access";
import { iso, rowsOf } from "../approvals/shared";
import { errorText, parseInput, ValidationError } from "../errors";
import { type OrgContext, userNameMap, withOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";
import { uuidInput } from "../tenancy/validation";
import { MCP_LOG_PAGE_SIZE, type McpLogFilters, type McpLogRow } from "./log-model";

const cutoff = sql`now() - interval '30 days'`;

export async function pruneMcpLogs(tx: Transaction, orgId: string): Promise<void> {
  await tx.execute(
    sql`DELETE FROM mcp_call_logs WHERE organization_id = ${orgId} AND occurred_at < ${cutoff}`,
  );
}

export async function recordMcpCall(
  ctx: OrgContext,
  entry: { server: string; tool: string; code: number; duration: number; client: string },
): Promise<void> {
  await withOrg(ctx, (tx) =>
    tx.execute(sql`
    INSERT INTO mcp_call_logs (organization_id, server, tool, response_code, user_id, duration_ms, client_name)
    SELECT ${ctx.orgId}::uuid, ${entry.server}, ${entry.tool}, ${entry.code}::integer,
      ${ctx.userId}::uuid, ${entry.duration}::integer, ${entry.client}
    WHERE NOT starts_with(${entry.server}, 'own_') OR EXISTS (
      SELECT 1 FROM mcp_servers WHERE organization_id = ${ctx.orgId} AND server = ${entry.server} FOR KEY SHARE
    )`),
  );
}

const filtersSchema = z.object({
  from: z.iso.date().optional(),
  before: z.iso.date().optional(),
  tool: z.string().min(1).max(128).optional(),
  status: z.enum(["success", "failed"]).optional(),
  userId: uuidInput.optional(),
  offset: z.number().int().min(0).default(0),
});
export async function readMcpLogs(ctx: OrgContext, server: string, input: McpLogFilters) {
  const { from, before, tool, status, userId, offset } = parseInput(filtersSchema, input);
  if (from && before && from > before)
    throw new ValidationError(
      {},
      errorText("mcpLogDateRange", "The end date must be on or after the start date."),
    );
  const admin = (await getAccessSnapshot(ctx)).profileKind === "administrator";
  const user = admin ? userId : ctx.userId;
  const base = [
    sql`organization_id = ${ctx.orgId}`,
    sql`server = ${server}`,
    sql`occurred_at >= ${cutoff}`,
    user && sql`user_id = ${user}`,
  ];
  const where = [
    ...base,
    from && sql`occurred_at >= (${from}::date::timestamp AT TIME ZONE ${ctx.timeZone ?? "UTC"})`,
    before &&
      sql`occurred_at < ((${before}::date + 1)::timestamp AT TIME ZONE ${ctx.timeZone ?? "UTC"})`,
    tool && sql`tool = ${tool}`,
    status && (status === "success" ? sql`response_code < 400` : sql`response_code >= 400`),
  ].filter((condition) => Boolean(condition));
  const [names, rows, facets] = await Promise.all([
    userNameMap(ctx),
    withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`
        SELECT * FROM mcp_call_logs WHERE ${sql.join(where, sql` AND `)}
        ORDER BY occurred_at DESC, id DESC LIMIT ${MCP_LOG_PAGE_SIZE + 1} OFFSET ${offset}`),
      ),
    ),
    withOrg(
      ctx,
      async (tx) =>
        rowsOf(
          await tx.execute(sql`SELECT array_agg(DISTINCT tool ORDER BY tool) AS tools,
        array_agg(DISTINCT user_id) AS people FROM mcp_call_logs
        WHERE ${sql.join(base.filter(Boolean), sql` AND `)}`),
        )[0],
    ),
  ]);
  return {
    tools: (facets?.tools as string[] | null) ?? [],
    people: admin
      ? ((facets?.people as string[] | null) ?? []).map((id) => ({
          id,
          name: names.get(id) ?? null,
        }))
      : [],
    more: rows.length > MCP_LOG_PAGE_SIZE,
    rows: rows.slice(0, MCP_LOG_PAGE_SIZE).map(
      (row): McpLogRow => ({
        id: String(row.id),
        tool: String(row.tool),
        code: Number(row.response_code),
        person: names.get(String(row.user_id)) ?? null,
        time: iso(row.occurred_at),
        duration: Number(row.duration_ms),
        client: String(row.client_name),
      }),
    ),
  };
}
