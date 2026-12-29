import { sql } from "drizzle-orm";
import type { Transaction } from "../tenancy/types";
import { failOrganizationMailboxSends } from "./organization-delivery";
import { MEMBER_REMOVED, mailboxOwnerKey } from "./types";

export interface MailLeft {
  /** Messages that waited to be sent and never will be. */
  cancelled: number;
  /** Files of what was deleted, for the caller to release once this is committed. */
  files: string[];
}

/**
 * Takes a member who is being removed out of the mail of the organization. What is linked to a
 * record or was shared is business correspondence and stays under the person's name, visible to
 * exactly those who saw it before; the private rest, the access to the provider and what still
 * waits to be sent go. Should the person come back, what stayed is theirs again: also the marks of
 * erased messages, or connecting the same address would bring those messages back.
 */
export async function leaveMail(tx: Transaction, orgId: string, userId: string): Promise<MailLeft> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`mail:${orgId}:${mailboxOwnerKey(userId)}`}, 0))`,
  );
  const box = await tx.execute(sql`
    UPDATE mail_mailboxes SET status = 'disconnected', last_error = ${MEMBER_REMOVED},
      credential_ref = NULL, receive_progress = NULL, last_sync_at = NULL,
      receive_since = NULL, receive_retry_at = NULL, receive_failures = 0
    WHERE organization_id = ${orgId} AND owner_user_id = ${userId} RETURNING id`);
  const id = box.rows[0]?.id as string | undefined;
  if (id === undefined) return { cancelled: 0, files: [] };
  await failOrganizationMailboxSends(tx, orgId, id);
  const inBox = sql`organization_id = ${orgId} AND mailbox_id = ${id}`;
  await tx.execute(sql`DELETE FROM mail_credentials WHERE ${inBox}`);
  await tx.execute(sql`DELETE FROM mail_sync_states WHERE ${inBox}`);
  const cancelled = await tx.execute(sql`
    UPDATE mail_outbox SET status = 'cancelled', last_error = ${MEMBER_REMOVED}
    WHERE ${inBox} AND status = 'queued' RETURNING id`);
  const messages = await tx.execute(sql`
    WITH gone AS (
      SELECT m.id FROM mail_messages m
      WHERE m.organization_id = ${orgId} AND m.mailbox_id = ${id} AND NOT m.shared_by_owner
        AND NOT EXISTS (SELECT FROM mail_links l
          WHERE l.organization_id = ${orgId} AND l.message_id = m.id)
    ), deleted AS (
      DELETE FROM mail_messages m USING gone g WHERE m.organization_id = ${orgId} AND m.id = g.id
    )
    SELECT DISTINCT a.blob_id FROM mail_attachments a JOIN gone g ON g.id = a.message_id
    WHERE a.organization_id = ${orgId} AND a.blob_id IS NOT NULL`);
  // Statements of their own: only they see what is left.
  const bodies = await tx.execute(sql`
    WITH gone AS (
      SELECT b.ref FROM mail_bodies b WHERE b.organization_id = ${orgId} AND b.mailbox_id = ${id}
        AND NOT EXISTS (SELECT FROM mail_messages m WHERE m.organization_id = ${orgId}
          AND m.mailbox_id = b.mailbox_id AND m.body_ref = b.ref)
    ), deleted AS (
      DELETE FROM mail_bodies b USING gone g
      WHERE b.organization_id = ${orgId} AND b.mailbox_id = ${id} AND b.ref = g.ref
    )
    SELECT DISTINCT i.blob_id FROM mail_body_images i JOIN gone g ON g.ref = i.ref
    WHERE i.organization_id = ${orgId} AND i.mailbox_id = ${id}`);
  await tx.execute(sql`
    DELETE FROM mail_threads t WHERE t.organization_id = ${orgId} AND t.mailbox_id = ${id}
      AND NOT EXISTS (SELECT FROM mail_messages m
        WHERE m.organization_id = ${orgId} AND (m.thread_id = t.id OR m.thread_id = t.receive_thread_id))`);
  await tx.execute(sql`
    DELETE FROM mail_mailboxes b WHERE b.organization_id = ${orgId} AND b.id = ${id}
      AND NOT EXISTS (SELECT FROM mail_messages m
        WHERE m.organization_id = ${orgId} AND m.mailbox_id = b.id)
      AND NOT EXISTS (SELECT FROM mail_receive_skips s
        WHERE s.organization_id = ${orgId} AND s.mailbox_id = b.id)`);
  return {
    cancelled: cancelled.rows.length,
    files: [...messages.rows, ...bodies.rows].map((row) => String(row.blob_id)),
  };
}

/** How many messages of each member wait to be sent, for whoever is about to remove one. */
export async function waitingMailCounts(
  tx: Transaction,
  orgId: string,
): Promise<Record<string, number>> {
  const { rows } = await tx.execute(sql`
    SELECT b.owner_user_id AS user_id, count(*)::int AS n FROM mail_outbox o
    JOIN mail_mailboxes b ON b.organization_id = o.organization_id AND b.id = o.mailbox_id
    WHERE o.organization_id = ${orgId} AND o.status = 'queued' GROUP BY 1`);
  return Object.fromEntries(rows.map((row) => [String(row.user_id), Number(row.n)]));
}
