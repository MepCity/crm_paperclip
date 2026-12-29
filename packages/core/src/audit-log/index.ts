import { sql } from "drizzle-orm";
import { closedModules } from "../access/team-setup";
import { type RecordAuditEvent, recordAuditEvents } from "../records/fixture/audit-events";
import { isLookupRelatedListKey } from "../records/related-list-ids";
import { type OrgContext, userNameMap, withOrg } from "../tenancy";
import { requireSecurityAccess } from "./guard";
import {
  AUDIT_AREAS,
  type AuditAction,
  type AuditEntry,
  type AuditQuery,
  type HistoryPage,
} from "./model";
import { decodeCursor, newestFirst, type Position, pageLimit, toPage } from "./page";

export { listLogins } from "./logins";
export * from "./model";
export { recordSettingChanges, type SettingChange } from "./record-settings";

/** What the viewer sees of a record: its name, if they may read that, and its fields. */
export type ReadableRecord = (
  module: string,
  id: string,
) => Promise<{ name: string | null; fields: Readonly<Record<string, unknown>> } | null>;

/**
 * Entries of settings that name a record tell somebody who is no administrator only what the
 * record itself does now. One that is gone cannot be asked any more, so it stays without a name.
 */
async function withReadableNames(entries: readonly AuditEntry[], read?: ReadableRecord) {
  await Promise.all(
    entries.map(async (entry) => {
      const { area, module, targetId, targetName } = entry;
      if (area !== "recycle_bin" && area !== "field_masking") return;
      if (area === "field_masking" && entry.action !== "revealed") return;
      const record =
        area === "field_masking" && read && module && targetId
          ? await read(module, targetId)
          : null;
      const fields = targetName?.slice(targetName.lastIndexOf(" · ") + 3).split(", ") ?? [];
      const shown = fields.filter((field) => record && Object.hasOwn(record.fields, field));
      entry.targetId = record && targetId;
      entry.targetName = record?.name
        ? [record.name, ...(shown.length ? [shown.join(", ")] : [])].join(" · ")
        : null;
    }),
  );
}

async function settingEntries(
  ctx: OrgContext,
  query: AuditQuery,
  area: string | null,
  after: Position | null,
  limit: number,
  closed: readonly string[],
): Promise<Omit<AuditEntry, "actorName">[]> {
  return withOrg(ctx, async (tx) => {
    const { rows } = await tx.execute(sql`
      WITH closed AS (SELECT jsonb_array_elements_text(${JSON.stringify(closed)}::jsonb) AS module)
      SELECT id, occurred_at, actor_id, area, action, module, target_id, target_name
      FROM audit_log
      WHERE organization_id = ${ctx.orgId}
        ${area ? sql`AND area = ${area}` : sql``}
        ${
          closed.length
            ? sql`AND (module IS NULL OR module NOT IN (SELECT module FROM closed))
                -- What ever worked with a closed module is not named, also not from before.
                AND (area NOT IN ('kiosks', 'custom_buttons', 'connected_workflows', 'incentives')
                  OR NOT EXISTS (SELECT 1 FROM audit_log other
                    WHERE other.organization_id = audit_log.organization_id
                      AND other.area = audit_log.area AND other.target_id = audit_log.target_id
                      AND other.module IN (SELECT module FROM closed)))`
            : sql``
        }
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
    return rows.map((row) => {
      const id = row.target_id as string | null;
      // Earlier column saves included lookup identities in settings audit entries.
      const privateTarget =
        row.area === "modules_fields" && id !== null && isLookupRelatedListKey(id);
      return {
        id: String(row.id),
        occurredAt: new Date(row.occurred_at as string).toISOString(),
        actorId: String(row.actor_id),
        area: AUDIT_AREAS.find((known) => known === row.area) ?? null,
        action: row.action as AuditAction,
        module: row.module as string | null,
        targetId: privateTarget ? null : id,
        targetName: privateTarget ? null : (row.target_name as string | null),
        open: false,
      };
    });
  });
}

async function namePurgedRecords(
  ctx: OrgContext,
  entries: AuditEntry[],
  closed: ReadonlySet<string>,
) {
  const missing = entries.filter(
    (entry) =>
      entry.area === null &&
      !entry.open &&
      entry.targetName === null &&
      entry.module !== null &&
      entry.targetId !== null &&
      !closed.has(entry.module),
  );
  if (!missing.length) return;
  // A filtered page can show a record's changes without showing its purge entry.
  const keys = missing.map(({ module, targetId }) => ({ module, target_id: targetId }));
  const { rows } = await withOrg(ctx, (tx) =>
    tx.execute(sql`
    SELECT DISTINCT ON (purge.module, purge.target_id) purge.module, purge.target_id, purge.target_name
    FROM audit_log purge
    JOIN jsonb_to_recordset(${JSON.stringify(keys)}::jsonb) AS wanted(module text, target_id text)
      ON wanted.module = purge.module AND wanted.target_id = purge.target_id
    WHERE purge.organization_id = ${ctx.orgId} AND purge.area = 'recycle_bin'
      AND purge.action = 'purged' AND purge.target_name IS NOT NULL
    ORDER BY purge.module, purge.target_id, purge.occurred_at DESC, purge.id DESC`),
  );
  const key = (module: unknown, id: unknown) => JSON.stringify([module, id]);
  const names = new Map(
    rows.map((row) => [key(row.module, row.target_id), String(row.target_name)]),
  );
  for (const entry of missing) {
    entry.targetName = names.get(key(entry.module, entry.targetId)) ?? null;
  }
}

/**
 * Changes of settings and records in one list, newest first. Only the Administrator profile sees
 * every record, so any other viewer gets the changes of settings alone.
 */
export async function listAudit(
  ctx: OrgContext,
  query: AuditQuery,
  /** Without it nobody but an administrator is told the name of a record. */
  read?: ReadableRecord,
): Promise<HistoryPage<AuditEntry>> {
  const { administrator } = await requireSecurityAccess(ctx);
  const limit = pageLimit(query.limit);
  const after = decodeCursor(query.cursor);
  const [kind, name = ""] = (query.entity ?? "").split(":");
  const closed = await closedModules(ctx);
  const [settings, records, names] = await Promise.all([
    kind === "record"
      ? []
      : settingEntries(ctx, query, kind === "setting" ? name : null, after, limit, [...closed]),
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
  const page = toPage(entries, limit);
  if (administrator) await namePurgedRecords(ctx, page.entries, closed);
  else await withReadableNames(page.entries, read);
  return page;
}
