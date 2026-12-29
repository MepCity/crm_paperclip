import { sql } from "drizzle-orm";
import type { Transaction } from "../tenancy/types";
import {
  type MailAsked,
  type MailSending,
  type MailSendingReading,
  type MailSendingRefusal,
  mailSendingError,
} from "./recipient-policy";
import { normalizeMailAddress } from "./service";
import { MAILBOX_DISCONNECTED } from "./types";

/** Queued messages owned by other writers must stop when their delivery mailbox goes away. */
export async function failOrganizationMailboxSends(
  tx: Transaction,
  organizationId: string,
  mailboxId: string,
  changedAddress?: string,
) {
  await tx.execute(sql`
    UPDATE mail_outbox o SET status = 'failed', last_error = ${MAILBOX_DISCONNECTED}
    FROM organization_email_addresses a
    WHERE o.organization_id = ${organizationId} AND a.organization_id = o.organization_id
      AND a.id = o.organization_address_id AND a.delivery_mailbox_id = ${mailboxId}
      AND o.status = 'queued'
      ${changedAddress === undefined ? sql`` : sql`AND a.verified_mailbox_address <> lower(${changedAddress})`}`);
}

/**
 * The setting for a mail that was asked for `at` a moment (`MailAsked`). A change of it waits for
 * whoever holds it, so a mail is either stored before the change, which then ends it, or refused.
 */
export async function sendingOf(
  tx: Transaction,
  organizationId: string,
  { at, hold }: MailAsked = {},
): Promise<MailSendingReading | undefined> {
  // The clock of the database, never one of the servers; nothing is asked for in the future.
  const started = sql`greatest(clock_timestamp(), sending_since)`;
  const { rows } = await tx.execute(sql`
    SELECT sending, test_address,
      ${at === undefined ? started : sql`least(${at}::timestamptz, ${started})`}::text AS asked_at,
      ${at === undefined ? sql`false` : sql`coalesce(${at}::timestamptz < sending_since, true)`} AS stale
    FROM mail_sender_settings WHERE organization_id = ${organizationId} ${hold ? sql`FOR SHARE` : sql``}`);
  const [row] = rows;
  return (
    row &&
    ({
      mode: row.sending,
      testAddress: row.test_address,
      askedAt: row.asked_at === null ? "" : String(row.asked_at),
      isStale: row.stale === true,
    } as MailSendingReading)
  );
}

/** Holds the setting for work that asks for mail; refuses it when that may not leave any more. */
export async function holdMailSending(
  tx: Transaction,
  organizationId: string,
  at?: string | null,
): Promise<string> {
  const sending = await sendingOf(tx, organizationId, { at, hold: true });
  if (!sending || sending.mode === "closed") throw mailSendingError("mail_sending_closed");
  if (sending.isStale) throw mailSendingError("mail_sending_changed");
  return sending.askedAt;
}

/**
 * Decides about what waits when the permission changes, in the transaction that changed it. What
 * was allowed before and still is goes on under the new one; everything else ends here, so that
 * no later change sends it. `since` is when the earlier permission began.
 */
export async function settleWaitingMail(
  tx: Transaction,
  organizationId: string,
  before: { mode: MailSending["mode"]; since: string | null },
  next: MailSending,
) {
  const toOthers = (address: string) => sql`EXISTS (SELECT FROM mail_messages m,
      jsonb_array_elements(m.to_list || m.cc_list || m.bcc_list) AS person
    WHERE m.organization_id = o.organization_id AND m.id = o.message_id
      AND lower(btrim(person->>'address')) <> ${normalizeMailAddress(address)})`;
  const others = next.mode === "test" ? toOthers(next.testAddress) : sql`false`;
  if (before.mode !== "closed" && next.mode !== "closed")
    await tx.execute(sql`
      UPDATE mail_outbox o SET requested_at = s.sending_since FROM mail_sender_settings s
      WHERE o.organization_id = ${organizationId} AND s.organization_id = o.organization_id
        AND o.status = 'queued' AND o.requested_at >= ${before.since}::timestamptz
        AND NOT ${others}`);
  const reason = (name: MailSendingRefusal) => sql`${name}::text`;
  await tx.execute(sql`
    UPDATE mail_outbox o SET status = 'failed', last_error = ${
      next.mode === "closed"
        ? reason("mail_sending_closed")
        : sql`CASE WHEN ${others} THEN ${reason("recipient_not_allowed")}
            ELSE ${reason("mail_sending_changed")} END`
    }
    FROM mail_sender_settings s
    WHERE o.organization_id = ${organizationId} AND s.organization_id = o.organization_id
      AND o.status = 'queued'
      AND ${next.mode === "closed" ? sql`true` : sql`coalesce(o.requested_at < s.sending_since, true)`}`);
}
