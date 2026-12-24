import { type SQL, sql } from "drizzle-orm";
import type { OutsideRecordFilters, SentEmail } from "../records/outside-filters";
import { systemOrgContext, withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";

/**
 * The filters of a list that ask about the mail of its records. A message counts for a viewer by
 * the rule of the Emails card: it lies in their own mailbox, or its owner has shared it.
 */
export function mailRecordFilters(
  ctx: Pick<OrgContext, "orgId" | "userId">,
): Omit<OutsideRecordFilters, "cadences"> {
  const read = async (query: SQL) =>
    (await withOrg(systemOrgContext(ctx.orgId), (tx) => tx.execute(query))).rows as Record<
      string,
      unknown
    >[];
  const ids = async (query: SQL) =>
    new Set((await read(query)).map((row) => String(row.record_id)));
  const seen = (module: string) => sql`
    FROM mail_links l
    JOIN mail_messages m ON m.organization_id = l.organization_id AND m.id = l.message_id
    WHERE l.organization_id = ${ctx.orgId} AND l.module = ${module.toLowerCase()}
      AND (m.shared_by_owner OR m.mailbox_id IN (SELECT id FROM mail_mailboxes
        WHERE organization_id = ${ctx.orgId} AND owner_user_id::text = ${ctx.userId}))`;
  // The outbox names its sent copies like this; what another mail program sent has the id of the
  // provider.
  const sentHere = sql`m.folder = 'sent' AND m.id LIKE '%-sent'`;
  const columns: Record<string, SQL> = {
    Sent_By: sql`(SELECT b.owner_user_id::text FROM mail_mailboxes b
      WHERE b.organization_id = m.organization_id AND b.id = m.mailbox_id) AS "Sent_By"`,
    Sent_Time: sql`to_char(m.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "Sent_Time"`,
    Subject: sql`m.subject AS "Subject"`,
    // Addresses in the order they were written; a hidden copy shows only in the message itself.
    Sent_To: sql`(SELECT string_agg(p->>'address', ', ' ORDER BY n)
      FROM jsonb_array_elements(m.to_list) WITH ORDINALITY AS x(p, n)) AS "Sent_To"`,
  };
  return {
    latestEmail: (module, { status, period }) =>
      ids(sql`
        SELECT z.record_id FROM (
          SELECT DISTINCT ON (l.record_id) l.record_id, m.organization_id, m.id, m.folder, m.at,
            m.mailbox_id, m.thread_id, m.in_reply_to
          ${seen(module)} AND m.folder <> 'draft'
          ORDER BY l.record_id, m.at DESC, m.id DESC
        ) z
        WHERE z.at >= ${period.from}::timestamptz AND z.at < ${period.to}::timestamptz
          AND z.folder = ${status === "sent" ? "sent" : "inbox"}
          ${
            status === "sent"
              ? sql``
              : sql`AND ${status === "replied" ? sql`` : sql`NOT`} EXISTS (
                SELECT FROM mail_messages s
                WHERE s.organization_id = z.organization_id AND s.mailbox_id = z.mailbox_id
                  AND s.folder = 'sent' AND s.at <= z.at
                  AND (s.thread_id = z.thread_id OR s.message_id_header = z.in_reply_to))`
          }`),
    emailed: (module) => ids(sql`SELECT DISTINCT l.record_id ${seen(module)} AND ${sentHere}`),
    async sentEmails(module, fields) {
      const asked = fields.flatMap((name) => columns[name] ?? []);
      const rows = await read(sql`
        SELECT ${sql.join([sql`l.record_id`, ...asked], sql`, `)} ${seen(module)} AND ${sentHere}`);
      return rows.map(({ record_id, ...row }) => ({
        recordId: String(record_id),
        fields: row as SentEmail["fields"],
      }));
    },
  };
}
