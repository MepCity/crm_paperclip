import { sql } from "drizzle-orm";
import { z } from "zod";
import { iso, rowsOf } from "../approvals/shared";
import { parseInput, ValidationError } from "../errors";
import { requireFunctionAdmin } from "../functions/admin";
import { getNotificationService } from "../notifications";
import { withOrg } from "../tenancy";
import { sandboxDoor } from "../tenancy/sandbox";
import type { OrgContext, Transaction } from "../tenancy/types";
import {
  type ApiUsageNoticeSettings,
  apiUsageCrossings,
  DEFAULT_API_NOTICE_THRESHOLDS,
  type NoticeState,
  validApiNoticeThresholds,
} from "./notice-model";

export function apiDailyCreditLimit(): number {
  const limit = Number(process.env.CRM_API_DAILY_CREDIT_LIMIT);
  return Number.isSafeInteger(limit) && limit > 0 && limit <= 2_147_483_647 ? limit : 50_000;
}

const settingsSchema = z.strictObject({
  enabled: z.boolean(),
  thresholds: z.array(z.number()).refine(validApiNoticeThresholds),
  recipients: z.array(z.uuid()),
});

async function storedNotices(
  tx: Transaction,
  orgId: string,
): Promise<ApiUsageNoticeSettings | null> {
  const [row] = rowsOf(
    await tx.execute(sql`
    SELECT s.enabled, s.thresholds, ARRAY(
      SELECT r.user_id FROM api_usage_notice_recipients r
      WHERE r.organization_id = s.organization_id AND r.settings_id = s.id ORDER BY r.user_id
    ) AS recipients
    FROM api_usage_notice_settings s WHERE s.organization_id = ${orgId} AND s.id = 'API'`),
  );
  return row
    ? {
        enabled: Boolean(row.enabled),
        thresholds: row.thresholds as number[],
        recipients: row.recipients as string[],
      }
    : null;
}

export async function readApiUsageNotices(ctx: OrgContext): Promise<ApiUsageNoticeSettings> {
  await requireFunctionAdmin(ctx);
  return withOrg(ctx, (tx) => storedNotices(tx, ctx.orgId)).then(
    (saved) =>
      saved ?? {
        enabled: false,
        thresholds: [...DEFAULT_API_NOTICE_THRESHOLDS],
        recipients: [],
      },
  );
}

/** The backup carries the configuration only. */
export async function apiUsageNoticesForBackup(
  ctx: OrgContext,
): Promise<ApiUsageNoticeSettings | null> {
  return withOrg(ctx, (tx) => storedNotices(tx, ctx.orgId));
}

export async function saveApiUsageNotices(
  ctx: OrgContext,
  input: unknown,
): Promise<ApiUsageNoticeSettings> {
  await requireFunctionAdmin(ctx);
  const parsed = parseInput(settingsSchema, input);
  const thresholds = [...parsed.thresholds].sort((a, b) => a - b);
  const recipients = [...new Set(parsed.recipients)];
  if (parsed.enabled && !recipients.length) throw new ValidationError({ recipients: ["required"] });
  return withOrg(ctx, async (tx) => {
    await lockUsageFlush(tx, ctx.orgId);
    await tx.execute(sql`
      INSERT INTO api_usage_notice_settings (organization_id, enabled, thresholds)
      VALUES (${ctx.orgId}, ${parsed.enabled}, ARRAY[${sql.join(
        thresholds.map((value) => sql`${value}::int`),
        sql`, `,
      )}])
      ON CONFLICT (organization_id, id) DO UPDATE
      SET enabled = EXCLUDED.enabled, thresholds = EXCLUDED.thresholds,
          notified = ARRAY(SELECT unnest(api_usage_notice_settings.notified)
                            INTERSECT SELECT unnest(EXCLUDED.thresholds))`);
    await tx.execute(sql`DELETE FROM api_usage_notice_recipients
      WHERE organization_id = ${ctx.orgId} AND settings_id = 'API'`);
    const { rowCount } = await tx.execute(sql`
      INSERT INTO api_usage_notice_recipients (organization_id, user_id)
      SELECT organization_id, user_id FROM memberships
      WHERE organization_id = ${ctx.orgId}
        AND user_id IN (SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(recipients)}::jsonb))`);
    if (rowCount !== recipients.length) throw new ValidationError({ recipients: ["invalid"] });
    const state = parsed.enabled ? await lockApiUsageNotices(tx, ctx.orgId) : null;
    if (state) await checkApiUsageNotices(tx, ctx, state, []);
    return { enabled: parsed.enabled, thresholds, recipients };
  });
}

/** Serializes a flush with first-time setup, before a settings row exists. */
export async function lockUsageFlush(tx: Transaction, orgId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`api-usage:${orgId}`}, 0))`);
}

export async function lockApiUsageNotices(
  tx: Transaction,
  orgId: string,
): Promise<NoticeState | null> {
  const [row] = rowsOf(
    await tx.execute(sql`
    SELECT enabled, thresholds, notified FROM api_usage_notice_settings
    WHERE organization_id = ${orgId} AND id = 'API' AND (enabled OR cardinality(notified) > 0)
    FOR UPDATE`),
  );
  return row
    ? {
        enabled: Boolean(row.enabled),
        thresholds: row.thresholds as number[],
        notified: row.notified as number[],
      }
    : null;
}

export async function readRollingUsage(tx: Transaction, orgId: string) {
  const [row] = rowsOf(
    await tx.execute(sql`
    WITH span AS (SELECT date_trunc('minute', statement_timestamp()) AS last)
    SELECT last, last - interval '24 hours' AS first, (
      SELECT coalesce(sum(done::bigint + failed), 0) FROM api_usage
      WHERE organization_id = ${orgId} AND bucket > last - interval '24 hours' AND bucket <= last
    ) AS used FROM span`),
  );
  if (!row) throw new Error("The API usage window could not be read.");
  return { first: iso(row.first), last: iso(row.last), used: Number(row.used) };
}

/** Called in the counter transaction with the settings row locked, including across processes. */
export async function checkApiUsageNotices(
  tx: Transaction,
  ctx: OrgContext,
  state: NoticeState,
  batch: readonly { bucket: string; done: number; failed: number }[],
): Promise<void> {
  const { orgId } = ctx;
  const { first, last, used } = await readRollingUsage(tx, orgId);
  const added = batch.reduce(
    (sum, row) => sum + (row.bucket > first && row.bucket <= last ? row.done + row.failed : 0),
    0,
  );
  const limit = apiDailyCreditLimit();
  const { notified, newlyReached } = apiUsageCrossings(state, used - added, used, limit);
  if (
    !newlyReached.length &&
    notified.length === state.notified.length &&
    notified.every((percent) => state.notified.includes(percent))
  )
    return;

  if (newlyReached.length) {
    // Same administrator profile as the settings page. Lock it against concurrent access changes.
    const eligible = rowsOf(
      await tx.execute(sql`
      SELECT r.user_id FROM memberships m
      JOIN api_usage_notice_recipients r USING (organization_id, user_id)
      JOIN member_access a USING (organization_id, user_id)
      JOIN access_profiles p ON p.organization_id = a.organization_id AND p.id = a.profile_id
      WHERE r.organization_id = ${orgId} AND r.settings_id = 'API' AND p.kind = 'administrator'
      ORDER BY r.user_id FOR SHARE OF m, a, p`),
    ).map((row) => String(row.user_id));
    const recipients = [];
    for (const id of eligible)
      if (!ctx.sandboxOf || (await sandboxDoor(orgId, id))) recipients.push(id);
    for (const percent of newlyReached)
      await getNotificationService().notify(tx, orgId, {
        recipients,
        kind: "api_usage_threshold",
        actorUserId: null,
        subject: { percent, used, limit },
      });
  }
  await tx.execute(sql`UPDATE api_usage_notice_settings
    SET notified = ARRAY(SELECT value::int FROM jsonb_array_elements_text(${JSON.stringify(notified)}::jsonb))
    WHERE organization_id = ${orgId} AND id = 'API'`);
}
