import { sql } from "drizzle-orm";
import { iso, isUuid, pgCode, type Row, rowsOf } from "../approvals/shared";
import { ConflictError, errorText, NotFoundError, ValidationError } from "../errors";
import { functionsNaming, type NamedBy, namedBy } from "../functions/naming";
import { parseInput, requireFunctionAdmin, stale } from "../functions/service";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { QUERY_LIMITS, queryInputSchema, type StoredQuery } from "./model";

// Administrators write queries; the code of a function runs them with the rights of the person it
// runs for (ADR 0035).

const queryRow = (row: Row): StoredQuery => ({
  id: String(row.id),
  name: String(row.name),
  apiName: String(row.api_name),
  description: String(row.description),
  text: String(row.body),
  revision: Number(row.revision),
  updatedAt: iso(row.updated_at),
  updatedBy: String(row.updated_by),
});
const notFound = () => new NotFoundError(errorText("queryNotFound", "Query not found."));

async function managed<T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
  await requireFunctionAdmin(ctx);
  try {
    return await withOrg(ctx, work);
  } catch (error) {
    if (pgCode(error) === "23505") throw new ValidationError({ apiName: ["taken"] });
    throw error;
  }
}

export function listQueries(ctx: OrgContext): Promise<StoredQuery[]> {
  return managed(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`SELECT * FROM queries WHERE organization_id = ${ctx.orgId}
        ORDER BY created_at, id`),
    ).map(queryRow),
  );
}

export function getQuery(ctx: OrgContext, id: string): Promise<StoredQuery> {
  return managed(ctx, async (tx) => {
    const [row] = isUuid(id)
      ? rowsOf(
          await tx.execute(
            sql`SELECT * FROM queries WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
          ),
        )
      : [];
    if (!row) throw notFound();
    return queryRow(row);
  });
}

/** For the code of a function: the text alone, whoever the function runs for. */
export async function queryForCode(ctx: OrgContext, apiName: string): Promise<string> {
  const [row] = await withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`SELECT body FROM queries WHERE organization_id = ${ctx.orgId}
        AND lower(api_name) = lower(${apiName})`),
    ),
  );
  if (!row) throw notFound();
  return String(row.body);
}

/** The caller has already checked the saved placement that names this query. */
export async function queryTextById(ctx: OrgContext, id: string): Promise<string> {
  if (!isUuid(id)) throw notFound();
  const [row] = await withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`SELECT body FROM queries
      WHERE organization_id = ${ctx.orgId} AND id = ${id}`),
    ),
  );
  if (!row) throw notFound();
  return String(row.body);
}

/** The text was checked against the modules by the caller, who has the record service. */
export async function createQuery(ctx: OrgContext, raw: unknown): Promise<StoredQuery> {
  const input = parseInput(queryInputSchema, raw);
  return managed(ctx, async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`queries:${ctx.orgId}`}, 0))`,
    );
    const [count] = rowsOf(
      await tx.execute(
        sql`SELECT count(*)::int AS count FROM queries WHERE organization_id = ${ctx.orgId}`,
      ),
    );
    if (Number(count?.count) >= QUERY_LIMITS.queries)
      throw new ConflictError(
        errorText("queryLimit", `You can keep ${QUERY_LIMITS.queries} queries at most.`, {
          max: QUERY_LIMITS.queries,
        }),
      );
    const [row] = rowsOf(
      await tx.execute(sql`INSERT INTO queries
        (organization_id, name, api_name, description, body, created_by, updated_by)
        VALUES (${ctx.orgId}, ${input.name}, ${input.apiName}, ${input.description},
          ${input.text}, ${ctx.userId}, ${ctx.userId}) RETURNING *`),
    );
    return queryRow(row as Row);
  });
}

export async function updateQuery(
  ctx: OrgContext,
  id: string,
  raw: unknown,
  revision: number,
): Promise<StoredQuery> {
  const input = parseInput(queryInputSchema, raw);
  return managed(ctx, async (tx) => {
    if (!isUuid(id)) throw notFound();
    const [row] = rowsOf(
      await tx.execute(sql`UPDATE queries SET name = ${input.name}, api_name = ${input.apiName},
        description = ${input.description}, body = ${input.text}, revision = revision + 1,
        updated_by = ${ctx.userId}, updated_at = now()
        WHERE organization_id = ${ctx.orgId} AND id = ${id} AND revision = ${revision} RETURNING *`),
    );
    if (row) return queryRow(row);
    const [exists] = rowsOf(
      await tx.execute(
        sql`SELECT 1 FROM queries WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
      ),
    );
    throw exists ? stale() : notFound();
  });
}

export function deleteQuery(ctx: OrgContext, id: string): Promise<{ id: string; name: string }> {
  return managed(ctx, async (tx) => {
    const [row] = isUuid(id)
      ? rowsOf(
          await tx.execute(sql`DELETE FROM queries WHERE organization_id = ${ctx.orgId}
            AND id = ${id} RETURNING id, name`),
        )
      : [];
    if (!row) throw notFound();
    return { id: String(row.id), name: String(row.name) };
  });
}

/** Functions that name it: a warning before it is renamed or deleted. */
export function queryUses(ctx: OrgContext, id: string): Promise<NamedBy[]> {
  return managed(ctx, async (tx) => {
    const [row] = isUuid(id)
      ? rowsOf(
          await tx.execute(
            sql`SELECT api_name FROM queries WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
          ),
        )
      : [];
    if (!row) throw notFound();
    return namedBy(tx, sql`${functionsNaming(ctx.orgId, String(row.api_name))} ORDER BY name`);
  });
}
