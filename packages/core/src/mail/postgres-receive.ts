import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "../database";
import { NotFoundError } from "../errors";
import type { HandlerContext, JobQueue } from "../jobs";
import { systemOrgContext, withOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";
import { folderOf } from "./connectors/gmail/mapping";
import { ConnectorError, type ConnectorMailbox } from "./connectors/gmail/port";
import type { mapReceivedContent, ReceiveProgress } from "./connectors/gmail/receive";
import { createPostgresMailRepository } from "./postgres-repository";

const db = <T>(orgId: string, work: (tx: Transaction) => Promise<T>) =>
  withOrg(systemOrgContext(orgId), work);

const eligible = sql`b.status = 'connected' AND b.receive_enabled AND b.credential_ref IS NOT NULL
  AND EXISTS (SELECT FROM memberships m WHERE m.organization_id = b.organization_id
    AND m.user_id = b.owner_user_id)
  AND EXISTS (SELECT FROM organizations o WHERE o.id = b.organization_id AND o.sandbox_of IS NULL)`;

const activeJob = sql`kind = 'mail_sync' AND status IN ('queued', 'running')`;

export async function enableMailboxReceiving(orgId: string, id: string, ownerId: string) {
  const { rows } = await db(orgId, (tx) =>
    tx.execute(sql`
    UPDATE mail_mailboxes b SET receive_enabled = true, receive_since = coalesce(receive_since, now())
    WHERE organization_id = ${orgId} AND id = ${id} AND owner_user_id = ${ownerId}
      AND status = 'connected' AND credential_ref IS NOT NULL RETURNING id`),
  );
  if (!rows.length) throw new NotFoundError();
}

/** Changing addresses resets progress and preserves correspondence in its original namespace. */
export async function prepareMailboxReceiving(orgId: string, id: string, address: string) {
  await db(orgId, async (tx) => {
    const changed = await tx.execute(sql`
      UPDATE mail_mailboxes SET receive_account = coalesce((
        SELECT m.gmail_account FROM mail_messages m WHERE m.organization_id = ${orgId}
          AND m.mailbox_id = ${id} AND lower(btrim(m.gmail_mailbox_address)) = lower(btrim(${address}))
          AND m.gmail_account IS NOT NULL LIMIT 1), gen_random_uuid()), receive_progress = NULL,
        receive_enabled = false, receive_skipped = 0, last_sync_at = NULL, receive_since = now(),
        receive_retry_at = NULL, receive_failures = 0
      WHERE organization_id = ${orgId} AND id = ${id}
        AND lower(btrim(address)) IS DISTINCT FROM lower(btrim(${address})) RETURNING id`);
    if (changed.rows.length) {
      await tx.execute(sql`UPDATE jobs SET run_at = now(), attempts = 0, last_error_code = NULL,
        last_error_at = NULL WHERE organization_id = ${orgId} AND payload->>'mailboxId' = ${id}
          AND kind = 'mail_sync' AND status = 'queued'`);
    }
  });
}

export async function enqueueMailboxReceiving(
  queue: JobQueue,
  orgId: string,
  mailboxId: string,
  ownerId?: string,
  wake = false,
) {
  return db(orgId, async (tx) => {
    const { rows } = await tx.execute(sql`
      SELECT b.id FROM mail_mailboxes b WHERE b.organization_id = ${orgId} AND b.id = ${mailboxId}
        AND ${eligible} ${
          ownerId ? sql`AND b.owner_user_id = ${ownerId}` : sql``
        } FOR UPDATE OF b`);
    if (!rows.length) return false;
    const pending = sql`organization_id = ${orgId} AND payload->>'mailboxId' = ${mailboxId}
      AND ${activeJob}`;
    if (wake) {
      const updated = await tx.execute(sql`UPDATE jobs SET run_at = least(run_at, now())
        WHERE ${pending} AND status = 'queued' AND attempts = 0 AND last_error_code IS NULL
          AND EXISTS (SELECT FROM mail_mailboxes b WHERE b.organization_id = ${orgId}
            AND b.id = ${mailboxId} AND b.receive_retry_at IS NULL
            AND (b.receive_progress IS NULL OR NOT (b.receive_progress ?| ARRAY[
              'ids', 'windowStart', 'page', 'recoverAfter', 'recoverScan'
            ])))
        RETURNING id`);
      if (updated.rows.length) return true;
    }
    const found = await tx.execute(sql`SELECT id FROM jobs WHERE ${pending}`);
    if (!found.rows.length) {
      await queue.enqueue(
        { organizationId: orgId },
        {
          kind: "mail_sync",
          payloadVersion: 1,
          payload: { mailboxId },
          idempotencyKey: randomUUID(),
        },
      );
    }
    return true;
  });
}

export async function recoverMailboxReceiving(queue: JobQueue, orgId: string) {
  const { rows } = await db(orgId, (tx) =>
    tx.execute(sql`
    SELECT b.id FROM mail_mailboxes b WHERE b.organization_id = ${orgId} AND ${eligible}
      AND NOT EXISTS (SELECT FROM jobs j WHERE j.organization_id = b.organization_id
        AND j.payload->>'mailboxId' = b.id AND ${activeJob})`),
  );
  for (const row of rows) await enqueueMailboxReceiving(queue, orgId, String(row.id));
}

export async function loadReceivingMailbox(orgId: string, id: string) {
  const { rows } = await db(orgId, (tx) =>
    tx.execute(sql`
    SELECT b.id, b.address, b.credential_ref, b.receive_account, b.receive_progress, b.receive_since,
      b.receive_retry_at, b.receive_failures
    FROM mail_mailboxes b WHERE b.organization_id = ${orgId} AND b.id = ${id} AND ${eligible}`),
  );
  const row = rows[0];
  if (!row?.address) return null;
  return {
    organizationId: orgId,
    id,
    address: String(row.address),
    credentialRef: String(row.credential_ref),
    account: String(row.receive_account),
    progress: row.receive_progress as ReceiveProgress | null,
    since: Date.parse(String(row.receive_since)),
    retryAt: row.receive_retry_at ? Date.parse(String(row.receive_retry_at)) : 0,
    failures: Number(row.receive_failures),
  };
}

type ReceivingMailbox = NonNullable<Awaited<ReturnType<typeof loadReceivingMailbox>>>;

/** Every write holds the grant and the queue lease for the duration of the transaction. */
async function fenced<T>(
  c: HandlerContext,
  box: ReceivingMailbox,
  write: (tx: Transaction) => Promise<T>,
) {
  c.signal.throwIfAborted();
  return db(c.organizationId, async (tx) => {
    const grant = await tx.execute(sql`SELECT b.id FROM mail_mailboxes b
      WHERE b.organization_id = ${box.organizationId} AND b.id = ${box.id}
        AND b.credential_ref = ${box.credentialRef} AND ${eligible} FOR UPDATE OF b`);
    if (!grant.rows.length) throw new ConnectorError("disconnected");
    const lease = await tx.execute(
      sql`SELECT id FROM jobs WHERE organization_id = ${box.organizationId}
      AND id = ${c.fence.id} AND locked_by = ${c.fence.lockedBy} AND lease_token = ${c.fence.leaseToken}
      AND status = 'running' AND lease_expires_at > clock_timestamp() FOR UPDATE`,
    );
    if (!lease.rows.length) throw new ConnectorError("disconnected");
    c.signal.throwIfAborted();
    return write(tx);
  });
}

export async function updateReceiving(
  c: HandlerContext,
  box: ReceivingMailbox,
  progress: ReceiveProgress | null,
  options: { complete?: boolean; expired?: boolean; skipped?: boolean; retryAt?: number } = {},
) {
  await fenced(c, box, (tx) => saveProgress(tx, box, progress, options));
}

async function saveProgress(
  tx: Transaction,
  box: ReceivingMailbox,
  progress: ReceiveProgress | null,
  {
    complete = false,
    expired = false,
    skipped = false,
    retryAt,
  }: {
    complete?: boolean;
    expired?: boolean;
    skipped?: boolean;
    retryAt?: number;
  } = {},
) {
  await tx.execute(
    sql`UPDATE mail_mailboxes SET receive_progress = ${JSON.stringify(progress)}::jsonb,
    receive_skipped = receive_skipped + ${skipped ? 1 : 0},
    receive_retry_at = ${retryAt ? new Date(retryAt).toISOString() : null}::timestamptz,
    receive_failures = CASE WHEN ${Boolean(retryAt)} THEN receive_failures + 1 ELSE 0 END,
    last_sync_at = CASE WHEN ${complete} THEN clock_timestamp() ELSE last_sync_at END,
    status = CASE WHEN ${expired} THEN 'error' ELSE status END,
    last_error = CASE WHEN ${expired} THEN 'auth_revoked' WHEN ${complete} THEN NULL ELSE last_error END
    WHERE organization_id = ${box.organizationId} AND id = ${box.id}`,
  );
}

/**
 * A leaky bucket keeps bursts under 900 units and refills by 1,800 units per minute.
 * The database clock and row lock cover parallel downloads, retries and restarts.
 */
export async function chargeMailboxReceive(box: ConnectorMailbox, cost: number) {
  const { rows } = await db(box.organizationId, (tx) =>
    tx.execute(sql`
    SELECT charge_google_mail_read(b.organization_id, b.id, b.credential_ref, ${cost}) AS charged
      FROM mail_mailboxes b
      WHERE b.organization_id = ${box.organizationId} AND b.id = ${box.id}
        AND b.credential_ref = ${box.credentialRef} AND ${eligible}`),
  );
  if (rows[0]?.charged !== true) throw new ConnectorError("retryable", 5);
}

/** A message that is here, or that must not come (back): also by the address, which the mailbox
 *  can leave and return to with another account. An older mark whose address nobody can tell any
 *  more holds for every account of the mailbox: an erased message must not return. */
export async function knownGmailMessage(box: ReceivingMailbox, id: string) {
  const { rows } = await db(box.organizationId, (tx) =>
    tx.execute(sql`
    SELECT id FROM mail_messages WHERE organization_id = ${box.organizationId}
      AND mailbox_id = ${box.id} AND gmail_account = ${box.account} AND gmail_message_id = ${id}
    UNION ALL SELECT message_key FROM mail_receive_skips WHERE organization_id = ${box.organizationId}
      AND mailbox_id = ${box.id} AND message_key = ${id}
      AND (account = ${box.account} OR mailbox_address IS NULL
        OR mailbox_address = lower(btrim(${box.address})))`),
  );
  return rows.length > 0;
}

export async function gmailMessagesAfter(box: ReceivingMailbox, after: string, limit: number) {
  const { rows } = await db(box.organizationId, (tx) =>
    tx.execute(sql`
    SELECT id, gmail_message_id FROM mail_messages WHERE organization_id = ${box.organizationId}
      AND mailbox_id = ${box.id} AND gmail_account = ${box.account} AND gmail_message_id IS NOT NULL
      AND id > ${after} ORDER BY id LIMIT ${limit}`),
  );
  return rows.map((row) => ({ id: String(row.id), providerId: String(row.gmail_message_id) }));
}

type ReceivedContent = NonNullable<ReturnType<typeof mapReceivedContent>>;
const repository = createPostgresMailRepository();

/** The delivery copy can arrive before the writer's outbox has settled. */
async function organizationSentCopy(
  tx: Transaction,
  box: ReceivingMailbox,
  providerId: string,
  messageId: string | null,
) {
  const { rows } = await tx.execute(sql`
    SELECT m.id, m.folder, m.mailbox_id FROM mail_messages m
    LEFT JOIN mail_outbox o ON o.organization_id = m.organization_id AND o.mailbox_id = m.mailbox_id
      AND o.organization_address_id = m.organization_address_id
      AND ((m.folder = 'draft' AND o.message_id = m.id)
        OR (m.folder = 'sent' AND o.id = left(m.id, -5) AND m.id = o.id || '-sent'))
    LEFT JOIN organization_email_addresses a
      ON a.organization_id = m.organization_id AND a.id = m.organization_address_id
      AND o.delivery_mailbox_id IS NULL
    WHERE m.organization_id = ${box.organizationId} AND m.organization_address_id IS NOT NULL
      AND coalesce(o.delivery_mailbox_id, a.delivery_mailbox_id) = ${box.id}
      AND coalesce(o.delivery_mailbox_address, a.verified_mailbox_address) = lower(btrim(${box.address}))
      AND (m.message_id_header = ${messageId} OR m.provider_message_key = ${providerId})
      AND (m.folder = 'sent' OR (m.folder = 'draft' AND o.status = 'sending'))
    ORDER BY (m.folder = 'sent') DESC, (m.provider_message_key = ${providerId}) DESC NULLS LAST LIMIT 1`);
  return rows[0];
}

async function reconcileThread(
  tx: Transaction,
  box: ReceivingMailbox,
  mapped: ReceivedContent,
  ownId: string | null,
) {
  const { message, thread } = mapped;
  const refs = [...new Set([message.inReplyTo, ...message.references].filter(Boolean))];
  const { rows } = await tx.execute(sql`
    SELECT DISTINCT m.thread_id AS id FROM mail_messages m
    WHERE m.organization_id = ${box.organizationId} AND m.mailbox_id = ${box.id}
      AND m.thread_id IS NOT NULL AND m.folder <> 'draft'
      AND (m.id = ${ownId} OR m.message_id_header IN
        (SELECT jsonb_array_elements_text(${JSON.stringify(refs)}::jsonb)))
    UNION SELECT m.thread_id AS id FROM mail_messages m
    WHERE m.organization_id = ${box.organizationId} AND m.mailbox_id = ${box.id}
      AND m.thread_id IS NOT NULL AND m.folder <> 'draft' AND ${message.messageIdHeader}::text IS NOT NULL
      AND (m.in_reply_to = ${message.messageIdHeader}
        OR m.reference_ids @> jsonb_build_array(${message.messageIdHeader}::text))
    UNION SELECT coalesce(t.receive_thread_id, t.id) AS id FROM mail_threads t
    WHERE t.organization_id = ${box.organizationId} AND t.mailbox_id = ${box.id}
      AND t.provider_thread_key = ${thread.providerThreadKey}`);
  const canonicalId = rows[0] ? (rows.map(({ id }) => String(id)).sort()[0] as string) : thread.id;
  await repository.putThread(thread);
  if (thread.id !== canonicalId) {
    await tx.execute(sql`UPDATE mail_threads SET receive_thread_id = ${canonicalId}
      WHERE organization_id = ${box.organizationId} AND id = ${thread.id}`);
  }
  if (rows.length > 1) {
    const old = rows.map(({ id }) => String(id)).filter((id) => id !== canonicalId);
    await tx.execute(sql`UPDATE mail_threads SET receive_thread_id = ${canonicalId}
      WHERE organization_id = ${box.organizationId} AND mailbox_id = ${box.id}
        AND (receive_thread_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(old)}::jsonb))
          OR id IN (SELECT jsonb_array_elements_text(${JSON.stringify(old)}::jsonb)))`);
    await tx.execute(sql`UPDATE mail_messages SET thread_id = ${canonicalId}
      WHERE organization_id = ${box.organizationId} AND mailbox_id = ${box.id}
      AND thread_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(old)}::jsonb))`);
  }
  return canonicalId;
}

async function storeMessage(
  tx: Transaction,
  box: ReceivingMailbox,
  providerId: string,
  mapped: ReceivedContent,
) {
  const { message } = mapped;
  const copy =
    message.folder === "sent"
      ? await organizationSentCopy(tx, box, providerId, message.messageIdHeader)
      : undefined;
  if (copy?.folder === "draft") throw new ConnectorError("retryable", 5);
  if (copy && copy.mailbox_id !== box.id) {
    await tx.execute(sql`INSERT INTO mail_receive_skips
      (organization_id, mailbox_id, account, message_key, mailbox_address)
      VALUES (${box.organizationId}, ${box.id}, ${box.account}, ${providerId}, lower(btrim(${box.address})))
      ON CONFLICT DO NOTHING`);
    return;
  }
  const own =
    message.folder === "sent" && !copy
      ? await tx.execute(sql`
    SELECT id, folder FROM mail_messages WHERE organization_id = ${box.organizationId}
      AND mailbox_id = ${box.id} AND (gmail_account = ${box.account} OR gmail_account IS NULL)
      AND (message_id_header = ${message.messageIdHeader}
        OR (provider_message_key = ${providerId} AND lower(btrim(${box.address})) = ANY (from_addresses)))
      AND (folder = 'sent' OR (folder = 'draft' AND message_id_header = ${message.messageIdHeader}
        AND EXISTS (SELECT FROM mail_outbox o WHERE o.organization_id = ${box.organizationId}
          AND o.message_id = mail_messages.id AND o.status = 'sending')))
      ORDER BY (provider_message_key = ${providerId}) DESC, (folder = 'sent') DESC LIMIT 1`)
      : null;
  if (own?.rows[0]?.folder === "draft") throw new ConnectorError("retryable", 5);
  const existing = copy ?? own?.rows[0];
  const ownId = existing ? String(existing.id) : null;
  const threadId = await reconcileThread(tx, box, mapped, ownId);
  const id = ownId ?? message.id;
  if (!ownId) {
    await repository.putBody(box.organizationId, box.id, id, mapped.body);
    await repository.upsertMessage({ ...message, providerMessageKey: id, threadId, bodyRef: id });
    if (mapped.attachments.length) {
      const files = mapped.attachments.map((part, index) => ({
        ...part,
        id: `${id}:inbound-${index}`,
        position: index,
      }));
      await tx.execute(sql`INSERT INTO mail_attachments
        (organization_id, id, message_id, position, name, size, content_type, storage, blob_ref, gmail_part)
        SELECT ${box.organizationId}::uuid, f.id, ${id}, f.position, f.name, f.size, f."contentType",
          CASE WHEN f.keep THEN 'stored' ELSE 'not_stored' END,
          CASE WHEN f.keep THEN 'inbound:' || f.key END, CASE WHEN f.keep THEN f.key END
        FROM jsonb_to_recordset(${JSON.stringify(files)}::jsonb)
          AS f(id text, position int, name text, size bigint, "contentType" text, keep boolean, key text)
        ON CONFLICT (organization_id, id) DO NOTHING`);
    }
  }
  const automated =
    mapped.automated || !message.receivedAt || Date.parse(message.receivedAt) < box.since;
  await tx.execute(
    sql`UPDATE mail_messages SET gmail_account = ${box.account}, gmail_message_id = ${providerId},
    gmail_mailbox_address = ${box.address}, gmail_thread_key = ${mapped.thread.providerThreadKey}, gmail_oversized = ${
      mapped.oversized && !ownId
    },
    received_for_automation = ${!automated}, thread_id = ${threadId}
    WHERE organization_id = ${box.organizationId} AND id = ${id}`,
  );
  await linkReceivedMessage(tx, box, id);
}

async function linkReceivedMessage(tx: Transaction, box: ReceivingMailbox, id: string) {
  await tx.execute(sql`
    UPDATE mail_messages m SET gmail_link_addresses = ARRAY(
      SELECT address FROM unnest(mail_participant_addresses(m.from_list, m.to_list, m.cc_list)) address
      WHERE address <> lower(btrim(${box.address}))
        AND NOT EXISTS (SELECT FROM memberships mem JOIN users u ON u.id = mem.user_id
          WHERE mem.organization_id = m.organization_id AND lower(btrim(u.email)) = address)
        AND NOT EXISTS (SELECT FROM organization_email_addresses a
          WHERE a.organization_id = m.organization_id AND a.status = 'verified'
            AND a.address_normalized = address))
    WHERE m.organization_id = ${box.organizationId} AND m.id = ${id}`);
  await tx.execute(sql`
    WITH addresses AS (
      SELECT address FROM mail_messages m CROSS JOIN LATERAL unnest(m.gmail_link_addresses) address
      WHERE m.organization_id = ${box.organizationId} AND m.id = ${id}
    ), matches AS (
      SELECT r.module, r.entry_key, a.address FROM addresses a JOIN record_store_entries r
        ON mail_record_address_candidates(r.data->'fields') && ARRAY[a.address]
      WHERE r.organization_id = ${box.organizationId} AND r.kind = 'record'
        AND r.module IN ('Leads', 'Contacts', 'Accounts')
        AND (r.module <> 'Leads' OR r.data->'fields'->>'Converted__s' IS DISTINCT FROM 'true')
        AND a.address = ANY (mail_record_addresses(r.organization_id, r.module, r.data->'fields'))
    ), ambiguous AS (SELECT EXISTS (SELECT FROM matches GROUP BY address HAVING count(*) > 1) AS value)
    INSERT INTO mail_links (organization_id, message_id, module, record_id, source, ambiguous)
    SELECT DISTINCT ${box.organizationId}::uuid, ${id}, lower(module), entry_key, 'auto', value
    FROM matches CROSS JOIN ambiguous ON CONFLICT DO NOTHING`);
}

export async function commitReceivedMessage(
  c: HandlerContext,
  box: ReceivingMailbox,
  progress: ReceiveProgress,
  providerId: string,
  labels: string[],
  mapped?: ReceivedContent | null,
  skipped = false,
  edits: string[] = [],
) {
  await fenced(c, box, async (tx) => {
    if (mapped) {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`mail-links:${box.organizationId}`}, 0))`,
      );
      await storeMessage(tx, box, providerId, mapped);
    }
    let newlySkipped = false;
    if (skipped) {
      const inserted = await tx.execute(sql`INSERT INTO mail_receive_skips
        (organization_id, mailbox_id, account, message_key, mailbox_address)
        VALUES (${box.organizationId}, ${box.id}, ${box.account}, ${providerId}, lower(btrim(${box.address})))
        ON CONFLICT DO NOTHING RETURNING message_key`);
      newlySkipped = inserted.rows.length > 0;
    } else {
      const finalLabels = mapped?.labels ?? labels;
      const unread = finalLabels.includes("UNREAD");
      const starred = finalLabels.includes("STARRED");
      const usable = !finalLabels.some((label) => ["TRASH", "SPAM", "DRAFT"].includes(label));
      await tx.execute(sql`
        UPDATE mail_messages SET
          unread = CASE WHEN (gmail_unread IS DISTINCT FROM ${unread} OR ${edits.includes(
            "UNREAD",
          )}) AND ${usable}
            THEN ${unread} ELSE unread END,
          starred = CASE WHEN (gmail_starred IS DISTINCT FROM ${starred} OR ${edits.includes(
            "STARRED",
          )}) AND ${usable}
            THEN ${starred} ELSE starred END,
          gmail_unread = CASE WHEN ${usable} THEN ${unread} ELSE gmail_unread END,
          gmail_starred = CASE WHEN ${usable} THEN ${starred} ELSE gmail_starred END,
          gmail_hidden = ${!folderOf(
            finalLabels,
          )} AND (folder <> 'sent' OR provider_message_key = id)
        WHERE organization_id = ${box.organizationId} AND mailbox_id = ${box.id}
          AND gmail_account = ${box.account} AND gmail_message_id = ${providerId}`);
    }
    await saveProgress(tx, box, progress, { skipped: newlySkipped });
  });
}

export async function hasConnectedReceivingMailboxes() {
  const { rows } = await getDb().execute(sql`SELECT has_connected_receiving_mailboxes() AS active`);
  return rows[0]?.active === true;
}
