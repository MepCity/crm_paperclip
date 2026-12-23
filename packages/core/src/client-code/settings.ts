import { sql } from "drizzle-orm";
import { rowsOf } from "../approvals/shared";
import { requireFunctionAdmin } from "../functions/service";
import { type OrgContext, withOrg } from "../tenancy";

/** Whether scripts and widgets run at all in this organization. */
export async function clientCodeEnabled(ctx: OrgContext): Promise<boolean> {
  const [row] = await withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(
        sql`SELECT enabled FROM client_code_settings WHERE organization_id = ${ctx.orgId}`,
      ),
    ),
  );
  return row?.enabled !== false;
}

export async function setClientCodeEnabled(ctx: OrgContext, enabled: boolean): Promise<void> {
  await requireFunctionAdmin(ctx);
  await withOrg(ctx, (tx) =>
    tx.execute(sql`INSERT INTO client_code_settings (organization_id, enabled, updated_by)
      VALUES (${ctx.orgId}, ${enabled}, ${ctx.userId})
      ON CONFLICT (organization_id) DO UPDATE
        SET enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now()`),
  );
}
