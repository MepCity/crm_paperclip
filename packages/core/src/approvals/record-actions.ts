import { sql } from "drizzle-orm";
import { withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { isAdmin, iso, type Row, rowsOf } from "./shared";

export type RecordApprovalAction = {
  id: string;
  kind: "approval" | "review";
  action: "submitted" | "approved" | "rejected" | "delegated" | "recalled" | "auto_approved";
  processName: string;
  rulePosition?: number;
  stageName?: string;
  actor: { id: string; name: string } | null;
  targetName: string | null;
  /** Only for administrators, the submitter and the approvers of the request. */
  comment: string | null;
  actedAt: string;
};

/**
 * The approval and review steps of one record, newest first, for its timeline. The caller has
 * already established that the user may read the record. Deletion, restore and conversion are
 * left out: the record history has its own events for them.
 */
export function recordApprovalActions(
  ctx: OrgContext,
  module: string,
  recordId: string,
): Promise<RecordApprovalAction[]> {
  return withOrg(ctx, async (tx) => {
    const admin = await isAdmin(tx, ctx);
    const rows = rowsOf(
      await tx.execute(sql`
        SELECT x.id, r.kind, x.action, x.comment, x.acted_at,
          coalesce(r.rule_snapshot->>'processName', p.name) AS process_name,
          r.rule_snapshot->>'position' AS rule_position,
          r.rule_snapshot->'steps'->(x.step - 1)->>'name' AS stage_name,
          x.actor_user_id, au.name AS actor_name, tu.name AS target_name,
          (r.submitter_user_id = ${ctx.userId} OR EXISTS (
            SELECT 1 FROM approval_request_approvers v WHERE v.organization_id = r.organization_id
              AND v.request_id = r.id AND v.user_id = ${ctx.userId})) AS involved
        FROM approval_actions x
        JOIN approval_requests r ON r.organization_id = x.organization_id AND r.id = x.request_id
        JOIN approval_processes p ON p.organization_id = r.organization_id AND p.id = r.process_id
        LEFT JOIN users au ON au.id = x.actor_user_id
        LEFT JOIN users tu ON tu.id = x.target_user_id
        WHERE x.organization_id = ${ctx.orgId} AND r.record_module = ${module}
          AND r.record_id = ${recordId}
          AND x.action NOT IN ('record_deleted', 'record_restored', 'record_converted')
        ORDER BY x.acted_at DESC, x.id DESC LIMIT 500`),
    );
    return rows.map((row: Row) => ({
      id: String(row.id),
      kind: row.kind as RecordApprovalAction["kind"],
      action: row.action as RecordApprovalAction["action"],
      processName: String(row.process_name),
      ...(row.rule_position ? { rulePosition: Number(row.rule_position) } : {}),
      ...(row.stage_name ? { stageName: String(row.stage_name) } : {}),
      actor: row.actor_user_id
        ? { id: String(row.actor_user_id), name: String(row.actor_name ?? "") }
        : null,
      targetName: row.target_name ? String(row.target_name) : null,
      comment: (admin || row.involved === true) && row.comment ? String(row.comment) : null,
      actedAt: iso(row.acted_at),
    }));
  });
}
