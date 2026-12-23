import { sql } from "drizzle-orm";
import { type OrgContext, withOrg } from "../tenancy";
import type { AuditAction, AuditArea } from "./model";

export interface SettingChange {
  area: AuditArea;
  action: AuditAction;
  module?: string | null;
  targetId?: string | null;
  targetName?: string | null;
}

const text = (value: string | null | undefined, max: number) => value?.trim().slice(0, max) || null;

/**
 * Notes finished changes of settings under the signed-in user. A change that names only its
 * target's id, such as a deletion, takes the name the target last had in the log.
 */
export async function recordSettingChanges(
  ctx: OrgContext,
  changes: readonly SettingChange[],
  now = new Date(),
): Promise<void> {
  if (changes.length === 0) return;
  const rows = changes.map((change) => ({
    area: change.area,
    action: change.action,
    module: text(change.module, 100),
    target_id: text(change.targetId, 200),
    target_name: text(change.targetName, 300),
  }));
  await withOrg(ctx, async (tx) => {
    await tx.execute(sql`
      INSERT INTO audit_log
        (organization_id, occurred_at, actor_id, area, action, module, target_id, target_name)
      SELECT ${ctx.orgId}, ${now.toISOString()}::timestamptz, ${ctx.userId},
        c.area, c.action, c.module, c.target_id,
        coalesce(c.target_name, (
          SELECT l.target_name FROM audit_log l
          WHERE l.organization_id = ${ctx.orgId} AND l.area = c.area
            AND l.target_id = c.target_id AND l.target_name IS NOT NULL
          ORDER BY l.occurred_at DESC LIMIT 1))
      FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
        AS c(area text, action text, module text, target_id text, target_name text)`);
  });
}
