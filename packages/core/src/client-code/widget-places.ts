import { sql } from "drizzle-orm";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";

export const widgetPlacementKey = (orgId: string) => `widgets:${orgId}`;

export const lockWidgetPlaces = (tx: Transaction, ctx: OrgContext) =>
  tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${widgetPlacementKey(ctx.orgId)}, 0))`,
  );

export async function widgetChoices(
  ctx: OrgContext,
  type: "wizard" | "blueprint",
  tx?: Transaction,
): Promise<{ id: string; name: string }[]> {
  const read = async (transaction: Transaction) => {
    const { rows } = await transaction.execute(sql`SELECT id, name FROM widgets
      WHERE organization_id = ${ctx.orgId} AND type = ${type} AND active ORDER BY name_key`);
    return rows.map(({ id, name }) => ({ id: String(id), name: String(name) }));
  };
  return tx ? read(tx) : withOrg(ctx, read);
}
