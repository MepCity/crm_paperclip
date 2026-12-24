import { sql } from "drizzle-orm";
import { iso, isUuid, type Row, rowsOf } from "../approvals/shared";
import { NotFoundError } from "../errors";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { type PathFinder, READY_PATH_FINDER } from "./model";

export * from "./model";

const fromRow = (row: Row): PathFinder => ({
  id: String(row.id),
  name: String(row.name),
  status: row.status as PathFinder["status"],
  stages: row.stages as PathFinder["stages"],
  updatedAt: iso(row.updated_at) as string,
});

export const listPathFinders = (ctx: OrgContext): Promise<PathFinder[]> =>
  withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`SELECT * FROM path_finders WHERE organization_id = ${ctx.orgId}
        ORDER BY updated_at DESC, id`),
    ).map(fromRow),
  );

export async function getPathFinder(ctx: OrgContext, id: string): Promise<PathFinder> {
  if (!isUuid(id)) throw new NotFoundError();
  const [row] = await withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`SELECT * FROM path_finders
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`),
    ),
  );
  if (!row) throw new NotFoundError();
  return fromRow(row);
}

export async function insertReadyPathFinder(tx: Transaction, orgId: string): Promise<void> {
  await tx.execute(sql`INSERT INTO path_finders (organization_id, name, stages)
    VALUES (${orgId}, ${READY_PATH_FINDER.name}, ${JSON.stringify(READY_PATH_FINDER.stages)}::jsonb)`);
}
