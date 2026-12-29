import { type SQL, sql } from "drizzle-orm";
import type { Transaction } from "../tenancy/types";
import {
  type MailAsked,
  type MailSending,
  type MailSendingReading,
  type MailSendingRefusal,
  mailSendingError,
} from "./recipient-policy";
import { MAIL_SEND_JOB_KIND, MAILBOX_DISCONNECTED } from "./types";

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
  const isBefore = (since: SQL) =>
    at === undefined ? sql`false` : sql`coalesce(${at}::timestamptz < ${since}, true)`;
  const { rows } = await tx.execute(sql`
    SELECT sending, test_address, to_jsonb(sending_since) #>> '{}' AS since,
      ${at === undefined ? started : sql`least(${at}::timestamptz, ${started})`}::text AS asked_at,
      ${isBefore(sql`sending_since`)} AS stale, ${isBefore(sql`test_address_since`)} AS test_stale
    FROM mail_sender_settings WHERE organization_id = ${organizationId} ${hold ? sql`FOR SHARE` : sql``}`);
  const [row] = rows;
  return (
    row &&
    ({
      mode: row.sending,
      testAddress: row.test_address,
      askedAt: row.asked_at === null ? "" : String(row.asked_at),
      since: String(row.since),
      isStale: row.stale === true,
      isStaleForTest: row.test_stale === true,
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
 * Begins another permission, in the transaction that stores the choice. The setting is held for
 * update, so this waits for the mail that is being stored under the old one and for its workers.
 */
export async function beginMailSending(
  tx: Transaction,
  organizationId: string,
  next: MailSending,
): Promise<void> {
  await tx.execute(sql`SELECT 1 FROM mail_sender_settings
    WHERE organization_id = ${organizationId} FOR UPDATE`);
  // One moment for the whole statement, which begins once the setting is held; later than what was
  // asked for so far, also when the clock of the database went back.
  // It is a whole millisecond, the next one: a time that the application works out, as for a step of
  // a cadence, knows no smaller part and would otherwise fall before it.
  const upTo = (at: SQL) => sql`date_trunc('milliseconds', ${at}) + interval '1 millisecond'`;
  const first = upTo(sql`statement_timestamp()`);
  const moment = upTo(sql`greatest(statement_timestamp(), s.sending_since)`);
  const same = sql`lower(btrim(excluded.test_address)) IS NOT DISTINCT FROM lower(btrim(s.test_address))`;
  await tx.execute(sql`
    INSERT INTO mail_sender_settings AS s
      (organization_id, sending, test_address, sending_revision, sending_since, test_address_since)
    VALUES (${organizationId}, ${next.mode}, ${next.testAddress}, 1, ${first}, ${first})
    ON CONFLICT (organization_id) DO UPDATE SET sending = excluded.sending,
      test_address = excluded.test_address, sending_revision = s.sending_revision + 1,
      sending_since = ${moment},
      test_address_since = CASE
        WHEN s.sending = 'closed' OR excluded.sending = 'closed' THEN ${moment}
        WHEN ${same} THEN s.test_address_since
        -- Another address: it could be written to since everybody could.
        WHEN s.sending = 'open' THEN s.sending_since
        ELSE ${moment} END`);
  // Nobody sees the permission before it has begun.
  await tx.execute(sql`SELECT pg_sleep(0.001)`);
  await endWaitingMail(tx, organizationId, next);
}

/**
 * Ends what waits and may not leave any more, so that no later change sends it, together with its
 * jobs. What was allowed all the time since it was asked for stays (`assertSendingAllowed`).
 */
async function endWaitingMail(tx: Transaction, organizationId: string, next: MailSending) {
  const toOthers = (address: SQL) => sql`EXISTS (SELECT FROM mail_messages m,
      jsonb_array_elements(m.to_list || m.cc_list || m.bcc_list) AS person
    WHERE m.organization_id = o.organization_id AND m.id = o.message_id
      AND lower(btrim(person->>'address')) <> ${address})`;
  const reason = (name: MailSendingRefusal) => sql`${name}::text`;
  const test = sql`lower(btrim(s.test_address))`;
  const ended = {
    closed: { which: sql`true`, why: reason("mail_sending_closed") },
    test: {
      which: sql`(${toOthers(test)} OR coalesce(o.requested_at < s.test_address_since, true))`,
      why: sql`CASE WHEN ${toOthers(test)} THEN ${reason("recipient_not_allowed")}
        ELSE ${reason("mail_sending_changed")} END`,
    },
    open: {
      which: sql`(coalesce(o.requested_at < s.sending_since, true)
        AND (s.test_address IS NULL OR coalesce(o.requested_at < s.test_address_since, true)
          OR ${toOthers(test)}))`,
      why: reason("mail_sending_changed"),
    },
  }[next.mode];
  // A job that a worker has already taken finds the message ended.
  await tx.execute(sql`
    WITH ended AS (
      UPDATE mail_outbox o SET status = 'failed', last_error = ${ended.why}
      FROM mail_sender_settings s
      WHERE o.organization_id = ${organizationId} AND s.organization_id = o.organization_id
        AND o.status = 'queued' AND ${ended.which}
      RETURNING o.id)
    UPDATE jobs j SET status = 'cancelled', finished_at = clock_timestamp(),
      updated_at = clock_timestamp()
    FROM ended WHERE j.organization_id = ${organizationId} AND j.kind = ${MAIL_SEND_JOB_KIND}
      AND j.status = 'queued' AND j.payload->>'outboxId' = ended.id`);
}
