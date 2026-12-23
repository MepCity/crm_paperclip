import { sql } from "drizzle-orm";
import { type RecordAuditEvent, recordAuditEvents } from "../records/fixture/audit-events";
import { type OrgContext, userNameMap, withOrg } from "../tenancy";
import { requireSecurityAccess } from "./guard";
import {
  AUDIT_AREAS,
  type AuditAction,
  type AuditArea,
  type AuditEntry,
  type AuditQuery,
  type HistoryPage,
} from "./model";
import { decodeCursor, newestFirst, type Position, pageLimit, toPage } from "./page";

export { listLogins } from "./logins";
export * from "./model";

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

async function settingEntries(
  ctx: OrgContext,
  query: AuditQuery,
  area: string | null,
  after: Position | null,
  limit: number,
): Promise<Omit<AuditEntry, "actorName">[]> {
  return withOrg(ctx, async (tx) => {
    const { rows } = await tx.execute(sql`
      SELECT id, occurred_at, actor_id, area, action, module, target_id, target_name
      FROM audit_log
      WHERE organization_id = ${ctx.orgId}
        ${area ? sql`AND area = ${area}` : sql``}
        ${query.action ? sql`AND action = ${query.action}` : sql``}
        ${query.actorId ? sql`AND actor_id = ${query.actorId}` : sql``}
        ${query.from ? sql`AND occurred_at >= ${query.from.toISOString()}::timestamptz` : sql``}
        ${query.before ? sql`AND occurred_at < ${query.before.toISOString()}::timestamptz` : sql``}
        ${
          after
            ? sql`AND (occurred_at, id::text COLLATE "C") < (${after.at}::timestamptz, ${after.id})`
            : sql``
        }
      ORDER BY occurred_at DESC, id::text COLLATE "C" DESC LIMIT ${limit + 1}`);
    return rows.map((row) => ({
      id: String(row.id),
      occurredAt: new Date(row.occurred_at as string).toISOString(),
      actorId: String(row.actor_id),
      area: AUDIT_AREAS.find((known) => known === row.area) ?? null,
      action: row.action as AuditAction,
      module: row.module as string | null,
      targetId: row.target_id as string | null,
      targetName: row.target_name as string | null,
      open: false,
    }));
  });
}

/**
 * Changes of settings and records in one list, newest first. Only the Administrator profile sees
 * every record, so any other viewer gets the changes of settings alone.
 */
export async function listAudit(
  ctx: OrgContext,
  query: AuditQuery,
): Promise<HistoryPage<AuditEntry>> {
  const { administrator } = await requireSecurityAccess(ctx);
  const limit = pageLimit(query.limit);
  const after = decodeCursor(query.cursor);
  const [kind, name = ""] = (query.entity ?? "").split(":");
  const [settings, records, names] = await Promise.all([
    kind === "record"
      ? []
      : settingEntries(ctx, query, kind === "setting" ? name : null, after, limit),
    kind === "setting" || !administrator
      ? ([] as RecordAuditEvent[])
      : recordAuditEvents(ctx, {
          module: kind === "record" ? name : null,
          action: query.action ?? null,
          actorId: query.actorId ?? null,
          from: query.from ?? null,
          before: query.before ?? null,
          after,
          limit: limit + 1,
        }),
    userNameMap(ctx),
  ]);
  const entries = [
    ...settings.map((entry) => ({ ...entry, actorName: names.get(entry.actorId) ?? null })),
    ...records.map(({ actorName, ...entry }) => ({
      ...entry,
      area: null,
      actorName: names.get(entry.actorId) ?? actorName,
    })),
  ].sort((a, b) => newestFirst({ at: a.occurredAt, id: a.id }, { at: b.occurredAt, id: b.id }));
  return toPage(entries, limit);
}
