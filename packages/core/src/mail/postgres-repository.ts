import { type SQL, sql } from "drizzle-orm";
import { ConflictError, NotFoundError, parseInput, ValidationError } from "../errors";
import { systemOrgContext, withOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";
import { emailImageIds } from "./email-html";
import { failOrganizationMailboxSends, sendingOf } from "./organization-delivery";
import { placeToken, readPlace } from "./paging";
import { writerMay } from "./right";
import { normalizeMailAddress } from "./service";
import {
  DELIVERY_UNKNOWN,
  MAILBOX_DISCONNECTED,
  type MailAttachmentMeta,
  type MailboxAccount,
  type MailContent,
  type MailConversation,
  type MailMessage,
  type MailOwner,
  type MailParticipant,
  type MailRecordLink,
  type MailRecordRef,
  type MailRepository,
  type MailThread,
  MEMBER_REMOVED,
  mailAttachmentMetaSchema,
  mailboxAccountSchema,
  mailboxAddressSchema,
  mailboxSyncStateSchema,
  mailMessageSchema,
  mailRecordLinkSchema,
  mailThreadSchema,
  type OutboxItem,
  type OutboxState,
  outboxItemSchema,
  type WaitingMail,
} from "./types";

type Row = Record<string, unknown>;
const json = (value: unknown) => sql`${JSON.stringify(value)}::jsonb`;
const texts = (values: readonly string[]) =>
  sql`(SELECT jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;
const textArray = (values: readonly string[]) => sql`ARRAY${texts(values)}`;
const refsOf = (refs: readonly MailRecordRef[]) =>
  sql`(SELECT x->>'module', x->>'recordId' FROM jsonb_array_elements(${JSON.stringify(refs)}::jsonb) AS x)`;
/** The exact stored moment, as a page token can carry it. */
const moment = (at: SQL) => sql`to_char(${at} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const iso = (value: unknown) => (value === null ? null : new Date(String(value)).toISOString());
const orNull = (value: unknown) => (value === null ? null : String(value));

const db = <T>(organizationId: string, work: (tx: Transaction) => Promise<T>) =>
  withOrg(systemOrgContext(organizationId), work);
const rowsOf = async (organizationId: string, query: SQL) =>
  (await db(organizationId, (tx) => tx.execute(query))).rows as Row[];

const codeOf = (error: unknown) => {
  const found = error as { code?: string; cause?: { code?: string } };
  return found?.code ?? found?.cause?.code;
};
/** `23505`: the id is taken. `23503`: what the row belongs to does not exist. */
async function written(organizationId: string, query: SQL, taken: string): Promise<Row[]> {
  try {
    return await rowsOf(organizationId, query);
  } catch (error) {
    if (codeOf(error) === "23505") throw new ConflictError(taken);
    if (codeOf(error) === "23503") throw new NotFoundError();
    throw error;
  }
}

const mailboxOf = (row: Row): MailboxAccount => ({
  organizationId: String(row.organization_id),
  id: String(row.id),
  ownerUserId: String(row.owner_user_id),
  provider: row.provider as MailboxAccount["provider"],
  status: row.status as MailboxAccount["status"],
  address: orNull(row.address),
  credentialRef: orNull(row.credential_ref),
  lastSyncAt: iso(row.last_sync_at),
  ...(row.receive_enabled === true ? { receiveEnabled: true } : {}),
  lastError: orNull(row.last_error),
  syncWindowDays: Number(row.sync_window_days),
  folders: row.folders as MailboxAccount["folders"],
});
const threadOf = (row: Row): MailThread => ({
  organizationId: String(row.organization_id),
  id: String(row.id),
  mailboxId: String(row.mailbox_id),
  source: row.source as MailThread["source"],
  providerThreadKey: orNull(row.provider_thread_key),
});
// JSONB does not keep the order of names, and a repeated send compares the two texts.
const people = (value: unknown) =>
  (value as MailParticipant[]).map(({ address, name }) => ({
    address,
    ...(name === undefined ? {} : { name }),
  }));
const messageOf = (row: Row): MailMessage => ({
  organizationId: String(row.organization_id),
  id: String(row.id),
  mailboxId: String(row.mailbox_id),
  threadId: orNull(row.thread_id),
  providerMessageKey: String(row.provider_message_key),
  ...(row.organization_address_id
    ? { organizationAddressId: String(row.organization_address_id) }
    : {}),
  messageIdHeader: orNull(row.message_id_header),
  inReplyTo: orNull(row.in_reply_to),
  references: row.reference_ids as string[],
  subject: String(row.subject),
  from: people(row.from_list),
  ...(row.reply_to_list == null ? {} : { replyTo: people(row.reply_to_list) }),
  to: people(row.to_list),
  cc: people(row.cc_list),
  bcc: people(row.bcc_list),
  sentAt: iso(row.sent_at),
  receivedAt: iso(row.received_at),
  folder: row.folder as MailMessage["folder"],
  summary: String(row.summary),
  bodyRef: orNull(row.body_ref),
  sharedByOwner: row.shared_by_owner === true,
});
const attachmentOf = (row: Row): MailAttachmentMeta => ({
  organizationId: String(row.organization_id),
  id: String(row.id),
  messageId: String(row.message_id),
  name: String(row.name),
  size: Number(row.size),
  contentType: String(row.content_type),
  storage: row.storage as MailAttachmentMeta["storage"],
  blobRef: orNull(row.blob_ref),
});
const linkOf = (row: Row): MailRecordLink => ({
  organizationId: String(row.organization_id),
  messageId: String(row.message_id),
  module: row.module as MailRecordLink["module"],
  recordId: String(row.record_id),
  source: row.source as MailRecordLink["source"],
  ambiguous: row.ambiguous === true,
});
const outboxOf = (row: Row): OutboxItem => ({
  organizationId: String(row.organization_id),
  id: String(row.id),
  mailboxId: String(row.mailbox_id),
  messageId: String(row.message_id),
  status: row.status as OutboxItem["status"],
  attempts: Number(row.attempts),
  nextAttemptAt: iso(row.next_attempt_at),
  lastError: orNull(row.last_error),
  scheduledAt: iso(row.scheduled_at),
  requestedAt: orNull(row.requested_at),
  right: {
    kind: row.sending_right as NonNullable<OutboxItem["right"]>["kind"],
    module: orNull(row.record_module),
  },
  recordId: orNull(row.record_id),
  ...(row.draft_state ? { draftState: String(row.draft_state) } : {}),
  ...(row.internal_sender === true ? { internalSender: true } : {}),
  ...(row.delivery_mailbox_id ? { deliveryMailboxId: String(row.delivery_mailbox_id) } : {}),
  ...(row.delivery_mailbox_address
    ? { deliveryMailboxAddress: String(row.delivery_mailbox_address) }
    : {}),
  ...(row.organization_address_id
    ? { organizationAddressId: String(row.organization_address_id) }
    : {}),
});

const waits = sql`(o.status IN ('queued', 'sending', 'failed')
  OR (o.status = 'cancelled' AND o.last_error IN (${MAILBOX_DISCONNECTED}, ${MEMBER_REMOVED})))`;
const dueAt = sql`coalesce(o.scheduled_at, o.created_at)`;
const stateIs = (state: OutboxState) =>
  state === "unknown"
    ? sql`(status = 'failed' AND last_error = ${DELIVERY_UNKNOWN})`
    : sql`status = ${state}`;

/** What `draft:<draft>:<file>` in a message that is being sent stands for (the compose window). */
/** A file of an e-mail template; only the application itself writes such a reference. */
const TEMPLATE_FILE = /^template:([0-9a-f-]{36}):([0-9a-f-]{36})$/;
const DRAFT_FILE = /^draft:([0-9a-f-]{36}):([0-9a-f-]{36})$/;

const waitingOf = (rows: readonly Row[]): WaitingMail[] =>
  rows.map((row) => {
    const item = outboxOf(row.item as Row);
    return {
      item,
      message: messageOf(row),
      at: new Date(String(row.due)).toISOString(),
      place: placeToken([String(row.due), item.id, item.mailboxId]),
    };
  });

/**
 * Mailboxes in PostgreSQL (ADR 0009 Addendum B). Every statement names the organization, and row
 * level security holds it there. Inside `withOrg` it joins the caller's transaction, so a message
 * and the job that sends it are stored together.
 */
export function createPostgresMailRepository(): MailRepository {
  return {
    transaction(organizationId, key, work) {
      return db(organizationId, async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`mail:${organizationId}:${key}`}, 0))`,
        );
        return work();
      });
    },

    async personalMailIdentity(organizationId, userId) {
      const [row] = await rowsOf(
        organizationId,
        sql`
        SELECT u.email, u.name FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.organization_id = ${organizationId} AND m.user_id::text = ${userId}`,
      );
      return row ? { email: String(row.email).trim(), name: String(row.name) } : null;
    },
    mailSending: (organizationId, asked) =>
      db(organizationId, (tx) => sendingOf(tx, organizationId, asked)),
    writerMay,
    async senderPolicy(organizationId, userId) {
      const [row] = await rowsOf(
        organizationId,
        sql`
        SELECT s.can_choose, a.id AS default_address_id,
          a.id IS NOT NULL AND NOT public.organization_mail_sender_usable(a.id) AS default_unavailable
        FROM mail_sender_settings s
        LEFT JOIN member_access ma ON ma.organization_id = s.organization_id
          AND ma.user_id::text = ${userId}
        LEFT JOIN organization_email_addresses a ON
          (a.organization_id, a.id) = (s.organization_id, s.default_address_id)
          AND (a.profile_ids IS NULL OR a.profile_ids ? (ma.profile_id::text))
        WHERE s.organization_id = ${organizationId}`,
      );
      return (
        row && {
          canChoose: row.can_choose === true,
          defaultAddressId: orNull(row.default_address_id),
          defaultUnavailable: row.default_unavailable === true,
        }
      );
    },
    async organizationMailSenders(organizationId, userId, addressId, lock) {
      const rows = await rowsOf(
        organizationId,
        sql`
        SELECT a.id, a.address_normalized, a.display_name, b.id AS delivery_id,
          b.credential_ref, a.verified_mailbox_address
        FROM organization_email_addresses a
        JOIN mail_mailboxes b ON (b.organization_id, b.id) = (a.organization_id, a.delivery_mailbox_id)
        JOIN memberships writer ON writer.organization_id = a.organization_id
          AND writer.user_id::text = ${userId}
        LEFT JOIN member_access ma ON (ma.organization_id, ma.user_id) = (writer.organization_id, writer.user_id)
        WHERE a.organization_id = ${organizationId}
          AND public.organization_mail_sender_usable(a.id)
          AND a.status = 'verified' AND b.provider = 'google' AND b.status = 'connected'
          AND b.credential_ref IS NOT NULL
          AND lower(btrim(b.address)) = a.verified_mailbox_address
          AND (a.profile_ids IS NULL OR a.profile_ids ? (ma.profile_id::text))
          ${addressId === undefined ? sql`` : sql`AND a.id::text = ${addressId}`}
        ORDER BY a.display_name, a.address_normalized
        ${lock ? sql`FOR SHARE OF a, b` : sql``}`,
      );
      return rows.map((row) => ({
        id: String(row.id),
        address: String(row.address_normalized),
        displayName: String(row.display_name),
        deliveryMailboxId: String(row.delivery_id),
        deliveryMailboxAddress: String(row.verified_mailbox_address),
        credentialRef: String(row.credential_ref),
      }));
    },
    async createMailbox(input) {
      const row = parseInput(mailboxAccountSchema, input);
      const [stored] = await written(
        row.organizationId,
        sql`INSERT INTO mail_mailboxes (organization_id, id, owner_user_id, provider, status,
            address, credential_ref, last_sync_at, last_error, sync_window_days, folders, receive_enabled)
          VALUES (${row.organizationId}, ${row.id}, ${row.ownerUserId}, ${row.provider},
            ${row.status}, ${row.address}, ${row.credentialRef}, ${row.lastSyncAt}, ${row.lastError},
            ${row.syncWindowDays}, ${textArray(row.folders)}, ${row.receiveEnabled ?? false})
          RETURNING *`,
        "A personal mailbox already exists.",
      );
      return mailboxOf(stored as Row);
    },
    async connectMailbox(organizationId, mailboxId, address, credentialRef) {
      const checked = parseInput(mailboxAddressSchema, address);
      await db(organizationId, async (tx) => {
        const rows = await written(
          organizationId,
          sql`UPDATE mail_mailboxes SET address = ${checked},
            credential_ref = ${credentialRef}, status = 'connected', last_error = NULL
            WHERE organization_id = ${organizationId} AND id = ${mailboxId} RETURNING id`,
          "A mailbox connection already exists.",
        );
        if (!rows.length) throw new NotFoundError();
        await failOrganizationMailboxSends(tx, organizationId, mailboxId, checked);
      });
    },
    async disconnectMailbox(organizationId, mailboxId) {
      await db(organizationId, async (tx) => {
        const inBox = sql`organization_id = ${organizationId} AND mailbox_id = ${mailboxId}`;
        const result = await tx.execute(sql`UPDATE mail_mailboxes
          SET status = 'disconnected', last_error = NULL, credential_ref = NULL
          WHERE organization_id = ${organizationId} AND id = ${mailboxId} RETURNING id`);
        if (!result.rows.length) throw new NotFoundError();
        await tx.execute(sql`DELETE FROM mail_credentials WHERE ${inBox}`);
        await tx.execute(sql`UPDATE mail_outbox SET status = 'cancelled', last_error = ${MAILBOX_DISCONNECTED}
          WHERE ${inBox} AND status = 'queued' AND organization_address_id IS NULL`);
        await failOrganizationMailboxSends(tx, organizationId, mailboxId);
      });
    },
    async findMailbox(organizationId, mailboxId) {
      const [row] = await rowsOf(
        organizationId,
        sql`SELECT * FROM mail_mailboxes
          WHERE organization_id = ${organizationId} AND id = ${mailboxId} AND owner_user_id IS NOT NULL`,
      );
      return row && mailboxOf(row);
    },
    async mailboxesOf(organizationId, ownerUserId) {
      const rows = await rowsOf(
        organizationId,
        // Compared as text: a system context has no user id at all.
        sql`SELECT * FROM mail_mailboxes WHERE organization_id = ${organizationId}
          AND owner_user_id::text = ${ownerUserId} ORDER BY id`,
      );
      return rows.map(mailboxOf);
    },
    async owners(organizationId, mailboxIds) {
      const rows = await rowsOf(
        organizationId,
        sql`SELECT b.id, b.owner_user_id, u.name, m.user_id IS NULL AS former
          FROM mail_mailboxes b JOIN users u ON u.id = b.owner_user_id
          LEFT JOIN memberships m
            ON m.organization_id = b.organization_id AND m.user_id = b.owner_user_id
          WHERE b.organization_id = ${organizationId} AND b.id IN ${texts(mailboxIds)}`,
      );
      return new Map(
        rows.map((row): [string, MailOwner] => [
          String(row.id),
          {
            userId: String(row.owner_user_id),
            name: orNull(row.name),
            former: row.former === true,
          },
        ]),
      );
    },
    async getSyncState(organizationId, mailboxId, folder) {
      const [row] = await rowsOf(
        organizationId,
        sql`SELECT s.* FROM mail_mailboxes b LEFT JOIN mail_sync_states s
            ON s.organization_id = b.organization_id AND s.mailbox_id = b.id AND s.folder = ${folder}
          WHERE b.organization_id = ${organizationId} AND b.id = ${mailboxId}`,
      );
      if (!row) throw new NotFoundError();
      return parseInput(mailboxSyncStateSchema, {
        organizationId,
        mailboxId,
        folder,
        cursor: orNull(row.cursor),
        lastSyncedAt: iso(row.last_synced_at),
        lastError: orNull(row.last_error),
      });
    },
    async putSyncState(input) {
      const row = parseInput(mailboxSyncStateSchema, input);
      await written(
        row.organizationId,
        sql`INSERT INTO mail_sync_states
            (organization_id, mailbox_id, folder, cursor, last_synced_at, last_error)
          VALUES (${row.organizationId}, ${row.mailboxId}, ${row.folder}, ${row.cursor},
            ${row.lastSyncedAt}, ${row.lastError})
          ON CONFLICT (organization_id, mailbox_id, folder) DO UPDATE SET cursor = excluded.cursor,
            last_synced_at = excluded.last_synced_at, last_error = excluded.last_error`,
        "",
      );
      return row;
    },
    async setMailboxStatus(organizationId, mailboxId, status, lastError) {
      const rows = await rowsOf(
        organizationId,
        sql`UPDATE mail_mailboxes SET status = ${status}, last_error = ${lastError}
          WHERE organization_id = ${organizationId} AND id = ${mailboxId} RETURNING id`,
      );
      if (!rows.length) throw new NotFoundError();
    },

    async putThread(input) {
      const row = parseInput(mailThreadSchema, input);
      const [stored] = await written(
        row.organizationId,
        sql`INSERT INTO mail_threads AS t
            (organization_id, id, mailbox_id, source, provider_thread_key)
          VALUES (${row.organizationId}, ${row.id}, ${row.mailboxId}, ${row.source},
            ${row.providerThreadKey})
          ON CONFLICT (organization_id, id) DO UPDATE SET source = excluded.source,
            provider_thread_key = excluded.provider_thread_key
            WHERE t.mailbox_id = excluded.mailbox_id
          RETURNING *`,
        "",
      );
      if (!stored) throw new ConflictError("A thread cannot move between mailboxes.");
      return threadOf(stored);
    },
    async upsertMessage(input) {
      const row = parseInput(mailMessageSchema, input);
      const addresses = [...new Set(row.from.map((p) => normalizeMailAddress(p.address)))];
      // Only the owner action may publish mail; connector input cannot bypass Q8.
      const [stored] = await written(
        row.organizationId,
        sql`INSERT INTO mail_messages (organization_id, id, mailbox_id, thread_id,
            provider_message_key, message_id_header, in_reply_to, reference_ids, subject, from_list,
            to_list, cc_list, bcc_list, from_addresses, sent_at, received_at, folder, summary,
            body_ref, reply_to_list, organization_address_id)
          SELECT ${row.organizationId}, ${row.id}, b.id, ${row.threadId}, ${row.providerMessageKey},
            ${row.messageIdHeader}, ${row.inReplyTo}, ${json(row.references)}, ${row.subject},
            ${json(row.from)}, ${json(row.to)}, ${json(row.cc)}, ${json(row.bcc)},
            ${textArray(addresses)}, ${row.sentAt}::timestamptz, ${row.receivedAt}::timestamptz,
            ${row.folder}, ${row.summary}, ${row.bodyRef},
            ${row.replyTo ? json(row.replyTo) : sql`NULL`}, ${row.organizationAddressId ?? null}::uuid
          FROM mail_mailboxes b
          WHERE b.organization_id = ${row.organizationId} AND b.id = ${row.mailboxId}
            AND (${row.threadId}::text IS NULL OR EXISTS (SELECT FROM mail_threads t
              WHERE t.organization_id = b.organization_id AND t.mailbox_id = b.id
                AND t.id = ${row.threadId}))
          ON CONFLICT (organization_id, mailbox_id, provider_message_key) DO NOTHING
          RETURNING *`,
        "A message with this ID already exists.",
      );
      if (stored) return messageOf(stored);
      const [known] = await rowsOf(
        row.organizationId,
        sql`SELECT * FROM mail_messages WHERE organization_id = ${row.organizationId}
          AND mailbox_id = ${row.mailboxId} AND provider_message_key = ${row.providerMessageKey}`,
      );
      if (!known) throw new NotFoundError();
      return messageOf(known);
    },
    async findMessage(organizationId, messageId) {
      const [row] = await rowsOf(
        organizationId,
        sql`SELECT * FROM mail_messages
          WHERE organization_id = ${organizationId} AND id = ${messageId}`,
      );
      return row && messageOf(row);
    },
    async replyOrganizationSender(organizationId, mailboxId, threadId) {
      const [row] = await rowsOf(
        organizationId,
        sql`
        SELECT organization_address_id FROM mail_messages
        WHERE organization_id = ${organizationId} AND mailbox_id = ${mailboxId}
          AND thread_id = ${threadId} AND folder = 'sent'
        ORDER BY at DESC, id COLLATE "C" DESC LIMIT 1`,
      );
      return row ? orNull(row.organization_address_id) : null;
    },
    async conversations(organizationId, { viewerId, scope, readable, limit, after }) {
      const own = sql`(SELECT id FROM mail_mailboxes
        WHERE organization_id = ${organizationId} AND owner_user_id::text = ${viewerId})`;
      const columns = sql`m.id, m.mailbox_id, m.conversation`;
      // Two halves, so that a member's own mail is read from its index alone.
      const included =
        "folder" in scope
          ? sql`
            SELECT ${columns}, m.at FROM mail_messages m
              WHERE m.organization_id = ${organizationId} AND m.folder = ${scope.folder}
                AND m.mailbox_id IN ${own} AND NOT m.gmail_hidden
            ${
              readable.length
                ? sql`UNION ALL SELECT ${columns}, m.at FROM mail_messages m
                  WHERE m.organization_id = ${organizationId} AND m.folder = ${scope.folder}
                    AND m.shared_by_owner AND NOT m.gmail_hidden AND m.mailbox_id NOT IN ${own}
                    AND EXISTS (SELECT FROM mail_links l WHERE l.organization_id = ${organizationId}
                      AND l.message_id = m.id AND (l.module, l.record_id) IN ${refsOf(readable)})`
                : sql``
            }`
          : sql`
            SELECT ${columns},
              CASE WHEN m.folder = 'draft' THEN coalesce(${dueAt}, m.at) ELSE m.at END AS at
            FROM mail_links l
            JOIN mail_messages m ON m.organization_id = l.organization_id AND m.id = l.message_id
            LEFT JOIN mail_outbox o ON o.organization_id = m.organization_id
              AND o.message_id = m.id AND m.folder = 'draft'
            WHERE l.organization_id = ${organizationId} AND l.module = ${scope.module}
              AND l.record_id = ${scope.recordId}
              AND (m.shared_by_owner OR m.mailbox_id IN ${own})
              AND ${scope.waiting ? sql`m.folder = 'draft' AND (o.id IS NULL OR ${waits})` : sql`m.folder <> 'draft'`}`;
      const start = after === undefined ? undefined : readPlace(after);
      const rows = await rowsOf(
        organizationId,
        sql`WITH included AS (${included}),
          groups AS (
            SELECT mailbox_id, conversation, max(at) AS latest FROM included GROUP BY 1, 2
          ),
          page AS (
            SELECT *, ${start ? sql`NULL::bigint` : sql`count(*) OVER ()`} AS total FROM groups
            ${
              start
                ? sql`WHERE latest < ${start[0]}::timestamptz OR (latest = ${start[0]}::timestamptz
                  AND (conversation COLLATE "C", mailbox_id COLLATE "C") > (${start[1]}, ${start[2]}))`
                : sql``
            }
            ORDER BY latest DESC, conversation COLLATE "C", mailbox_id COLLATE "C"
            LIMIT ${limit + 1}
          ), page_senders AS MATERIALIZED (
            SELECT p.*, reply.organization_address_id AS reply_organization_address_id
            FROM page p
            LEFT JOIN LATERAL (
              SELECT sent.organization_address_id FROM mail_messages sent
              WHERE sent.organization_id = ${organizationId} AND sent.mailbox_id = p.mailbox_id
                AND sent.conversation = p.conversation AND sent.folder = 'sent'
                AND p.mailbox_id IN ${own}
              ORDER BY sent.at DESC, sent.id COLLATE "C" DESC LIMIT 1
            ) reply ON true
          ), page_rows AS (
            SELECT p.*, i.id, i.at FROM page_senders p
            JOIN included i ON i.mailbox_id = p.mailbox_id AND i.conversation = p.conversation
            ${
              "folder" in scope
                ? sql`UNION ALL
              SELECT p.*, other.id, other.at FROM page_senders p JOIN mail_messages other
                ON other.thread_id = substring(p.conversation from 3)
              WHERE p.conversation LIKE 't:%' AND p.mailbox_id IN ${own}
                AND other.organization_id = ${organizationId} AND other.mailbox_id = p.mailbox_id
                AND other.folder <> 'draft' AND other.folder <> ${scope.folder}
                AND NOT other.gmail_hidden`
                : sql``
            }
          )
          SELECT m.*, p.total, ${moment(sql`p.latest`)} AS latest,
            p.reply_organization_address_id
          FROM page_rows p
          JOIN mail_messages m ON m.organization_id = ${organizationId} AND m.id = p.id
          ORDER BY p.latest DESC, p.conversation COLLATE "C", p.mailbox_id COLLATE "C",
            p.at, m.id COLLATE "C"`,
      );
      const groups = new Map<string, MailConversation>();
      for (const row of rows) {
        const place: [string, string, string] = [
          String(row.latest),
          String(row.conversation),
          String(row.mailbox_id),
        ];
        const key = JSON.stringify(place.slice(1));
        const group = groups.get(key) ?? {
          mailboxId: place[2],
          ...(row.reply_organization_address_id
            ? { replyOrganizationAddressId: String(row.reply_organization_address_id) }
            : {}),
          messages: [],
          place: placeToken(place),
        };
        group.messages.push(messageOf(row));
        groups.set(key, group);
      }
      const all = [...groups.values()];
      return {
        conversations: all.slice(0, limit),
        next: all.length > limit ? (all[limit - 1]?.place ?? null) : null,
        total: start ? null : Number(rows[0]?.total ?? 0),
      };
    },
    async sharedRecords(organizationId, viewerId, folder) {
      const rows = await rowsOf(
        organizationId,
        sql`SELECT DISTINCT l.module, l.record_id FROM mail_messages m
          JOIN mail_mailboxes b ON b.organization_id = m.organization_id AND b.id = m.mailbox_id
          JOIN mail_links l ON l.organization_id = m.organization_id AND l.message_id = m.id
          WHERE m.organization_id = ${organizationId} AND m.folder = ${folder}
            AND m.shared_by_owner AND NOT m.gmail_hidden AND b.owner_user_id::text <> ${viewerId}`,
      );
      return rows.map((row) => ({
        module: row.module as MailRecordRef["module"],
        recordId: String(row.record_id),
      }));
    },
    async hasReply(organizationId, { module, recordId, address, since, viewerId }) {
      const own = viewerId
        ? sql`(m.gmail_message_id IS NULL OR EXISTS (SELECT FROM mail_mailboxes b
        WHERE b.organization_id = m.organization_id AND b.id = m.mailbox_id
          AND b.owner_user_id::text = ${viewerId}))`
        : sql`true`;
      const late = sql`m.organization_id = ${organizationId} AND m.folder = 'inbox'
        AND m.received_for_automation
        AND (m.received_at IS NULL OR m.received_at >= ${since.toISOString()}::timestamptz)`;
      const [row] = await rowsOf(
        organizationId,
        sql`SELECT EXISTS (SELECT FROM mail_links l JOIN mail_messages m
            ON m.organization_id = l.organization_id AND m.id = l.message_id
            WHERE l.organization_id = ${organizationId} AND l.module = ${module}
              AND l.record_id = ${recordId} AND ${late} AND (m.shared_by_owner OR ${own}))
          OR ${
            address === null
              ? sql`false`
              : sql`EXISTS (SELECT FROM mail_messages m
                WHERE m.from_addresses @> ${textArray([normalizeMailAddress(address)])} AND ${late} AND ${own})`
          } AS found`,
      );
      return row?.found === true;
    },
    async setShared(organizationId, messageId, shared) {
      const rows = await rowsOf(
        organizationId,
        sql`UPDATE mail_messages SET shared_by_owner = ${shared}
          WHERE organization_id = ${organizationId} AND id = ${messageId} RETURNING id`,
      );
      if (!rows.length) throw new NotFoundError();
    },
    async setMarks(organizationId, messageIds, { unread, starred }) {
      await db(organizationId, async (tx) => {
        const { rows } = await tx.execute(sql`UPDATE mail_messages SET
            unread = coalesce(${unread ?? null}::boolean, unread),
            starred = coalesce(${starred ?? null}::boolean, starred)
          WHERE organization_id = ${organizationId} AND id IN ${texts(messageIds)} RETURNING id`);
        if (rows.length !== new Set(messageIds).size) throw new NotFoundError();
      });
    },
    async putBody(organizationId, mailboxId, ref, { body, bodyHtml, templateId }) {
      await db(organizationId, async (tx) => {
        const box = await tx.execute(sql`SELECT owner_user_id FROM mail_mailboxes
          WHERE organization_id = ${organizationId} AND id = ${mailboxId}`);
        if (!box.rows[0]) throw new NotFoundError();
        await tx.execute(sql`
          INSERT INTO mail_bodies (organization_id, mailbox_id, ref, body, body_html)
          VALUES (${organizationId}, ${mailboxId}, ${ref}, ${body}, ${bodyHtml ?? null})
          ON CONFLICT DO NOTHING`);
        const images = emailImageIds(bodyHtml ?? "");
        if (!images.length) return;
        if (templateId) {
          await tx.execute(sql`
            INSERT INTO mail_body_images (organization_id, mailbox_id, ref, blob_id, name)
            SELECT DISTINCT ON (f.blob_id) f.organization_id, ${mailboxId}, ${ref}, f.blob_id, f.name
            FROM email_template_files f WHERE f.organization_id = ${organizationId} AND f.inline
              AND f.template_id = ${templateId} AND f.blob_id::text IN ${texts(images)}
            ON CONFLICT DO NOTHING`);
          return;
        }
        // The draft goes once the message is accepted, so its images get a second reference.
        await tx.execute(sql`
          INSERT INTO mail_body_images (organization_id, mailbox_id, ref, blob_id, name)
          SELECT DISTINCT ON (a.blob_id) a.organization_id, ${mailboxId}, ${ref}, a.blob_id, a.name
          FROM mail_draft_attachments a JOIN mail_drafts d
            ON d.organization_id = a.organization_id AND d.id = a.draft_id
          WHERE a.organization_id = ${organizationId}
            AND d.owner_user_id = ${String(box.rows[0].owner_user_id)}
            AND a.blob_id::text IN ${texts(images)}
          ON CONFLICT DO NOTHING`);
      });
    },
    async contents(organizationId, messageIds, metadataOnly = false) {
      const rows = await rowsOf(
        organizationId,
        sql`SELECT m.id, m.unread, m.starred, m.gmail_oversized, m.gmail_message_id IS NOT NULL AS inbound
          ${metadataOnly ? sql`` : sql`, b.body, b.body_html`} FROM mail_messages m
          ${
            metadataOnly
              ? sql``
              : sql`LEFT JOIN mail_bodies b ON b.organization_id = m.organization_id
            AND b.mailbox_id = m.mailbox_id AND b.ref = m.body_ref`
          }
          WHERE m.organization_id = ${organizationId} AND m.id IN ${texts(messageIds)}`,
      );
      return new Map(
        rows.map((row): [string, MailContent] => [
          String(row.id),
          {
            body: String(row.body ?? ""),
            ...(typeof row.body_html === "string" ? { bodyHtml: row.body_html } : {}),
            ...(row.inbound === true ? { inbound: true } : {}),
            ...(row.gmail_oversized === true ? { oversized: true } : {}),
            unread: row.unread === true,
            starred: row.starred === true,
          },
        ]),
      );
    },

    async putAttachment(input) {
      const row = parseInput(mailAttachmentMetaSchema, input);
      return db(row.organizationId, async (tx) => {
        const draft = DRAFT_FILE.exec(row.blobRef ?? "");
        const template = TEMPLATE_FILE.exec(row.blobRef ?? "");
        // The file of the sender's own draft, or the one another copy of the message holds already.
        const found = draft
          ? await tx.execute(sql`
              SELECT coalesce(
                (SELECT a.blob_id FROM mail_attachments a JOIN mail_messages o
                  ON o.organization_id = a.organization_id AND o.id = a.message_id
                  WHERE a.organization_id = m.organization_id AND o.mailbox_id = m.mailbox_id
                    AND a.blob_ref = ${row.blobRef} AND a.blob_id IS NOT NULL
                    AND o.provider_message_key = ${`outbox:${draft[1]}`} LIMIT 1),
                (SELECT a.blob_id FROM mail_draft_attachments a JOIN mail_drafts d
                  ON d.organization_id = a.organization_id AND d.id = a.draft_id
                  JOIN mail_mailboxes b ON b.organization_id = m.organization_id
                    AND b.id = m.mailbox_id AND b.owner_user_id = d.owner_user_id
                  WHERE a.organization_id = m.organization_id AND NOT a.inline
                    AND d.id::text = ${draft[1]} AND a.id::text = ${draft[2]}),
                -- One of several messages that were made of a draft that is gone by now.
                (SELECT a.blob_id FROM mail_attachments a JOIN mail_messages o
                  ON o.organization_id = a.organization_id AND o.id = a.message_id
                  WHERE a.organization_id = m.organization_id AND o.mailbox_id = m.mailbox_id
                    AND a.blob_ref = ${row.blobRef} AND a.blob_id IS NOT NULL LIMIT 1)
              ) AS blob_id
              FROM mail_messages m
              WHERE m.organization_id = ${row.organizationId} AND m.id = ${row.messageId}`)
          : template
            ? await tx.execute(sql`
                SELECT coalesce(
                  (SELECT a.blob_id FROM mail_attachments a
                    WHERE a.organization_id = ${row.organizationId} AND a.blob_ref = ${row.blobRef}
                      AND a.blob_id IS NOT NULL LIMIT 1),
                  (SELECT f.blob_id FROM email_template_files f
                    WHERE f.organization_id = ${row.organizationId} AND NOT f.inline
                      AND f.template_id::text = ${template[1]} AND f.id::text = ${template[2]})
                ) AS blob_id`)
            : null;
        const blobId = found?.rows[0]?.blob_id ?? null;
        // A message must not leave without a file its writer sees in it.
        if (found?.rows.length && !blobId)
          throw new ValidationError({ attachments: ["This file is no longer there."] });
        const [stored] = await written(
          row.organizationId,
          sql`INSERT INTO mail_attachments AS a (organization_id, id, message_id, position, name,
              size, content_type, storage, blob_ref, blob_id)
            VALUES (${row.organizationId}, ${row.id}, ${row.messageId},
              (SELECT coalesce(max(position), 0) + 1 FROM mail_attachments
                WHERE organization_id = ${row.organizationId} AND message_id = ${row.messageId}),
              ${row.name}, ${row.size}, ${row.contentType}, ${row.storage}, ${row.blobRef}, ${blobId})
            ON CONFLICT (organization_id, id) DO UPDATE SET name = excluded.name,
              size = excluded.size, content_type = excluded.content_type,
              storage = excluded.storage, blob_ref = excluded.blob_ref,
              blob_id = CASE WHEN a.blob_ref = excluded.blob_ref
                THEN coalesce(excluded.blob_id, a.blob_id) ELSE excluded.blob_id END
              WHERE a.message_id = excluded.message_id
            RETURNING *`,
          "",
        );
        if (!stored) throw new ConflictError("An attachment cannot move between messages.");
        return attachmentOf(stored);
      });
    },
    async attachments(organizationId, messageIds) {
      const rows = await rowsOf(
        organizationId,
        sql`SELECT * FROM mail_attachments WHERE organization_id = ${organizationId}
          AND message_id IN ${texts(messageIds)} ORDER BY message_id, position, id`,
      );
      return rows.map(attachmentOf);
    },

    async putLink(input) {
      const row = parseInput(mailRecordLinkSchema, input);
      const [stored] = await written(
        row.organizationId,
        // Automatic relinking must not replace a deliberate manual association.
        sql`INSERT INTO mail_links AS l
            (organization_id, message_id, module, record_id, source, ambiguous)
          VALUES (${row.organizationId}, ${row.messageId}, ${row.module}, ${row.recordId},
            ${row.source}, ${row.ambiguous})
          ON CONFLICT (organization_id, message_id, module, record_id) DO UPDATE SET
            ambiguous = CASE WHEN l.source = 'manual' AND excluded.source = 'auto'
              THEN l.ambiguous ELSE excluded.ambiguous END,
            source = CASE WHEN l.source = 'manual' THEN l.source ELSE excluded.source END
          RETURNING *`,
        "",
      );
      return linkOf(stored as Row);
    },
    async links(organizationId, messageIds) {
      const rows = await rowsOf(
        organizationId,
        sql`SELECT * FROM mail_links WHERE organization_id = ${organizationId}
          AND message_id IN ${texts(messageIds)} ORDER BY message_id, module, record_id`,
      );
      return rows.map(linkOf);
    },
    async removeLink(organizationId, messageId, module, recordId) {
      await rowsOf(
        organizationId,
        sql`DELETE FROM mail_links WHERE organization_id = ${organizationId}
          AND message_id = ${messageId} AND module = ${module} AND record_id = ${recordId}`,
      );
    },
    async moveLinks(organizationId, from, to) {
      await db(organizationId, async (tx) => {
        const old = sql`organization_id = ${organizationId} AND module = ${from.module}
          AND record_id = ${from.recordId}`;
        await tx.execute(sql`
          INSERT INTO mail_links (organization_id, message_id, module, record_id, source, ambiguous)
          SELECT organization_id, message_id, ${to.module}, ${to.recordId}, source, ambiguous
          FROM mail_links WHERE ${old} ON CONFLICT DO NOTHING`);
        await tx.execute(sql`DELETE FROM mail_links WHERE ${old}`);
      });
    },

    async putOutboxItem(input) {
      const row = parseInput(outboxItemSchema, input);
      const [stored] = await written(
        row.organizationId,
        sql`INSERT INTO mail_outbox AS o (organization_id, id, mailbox_id, message_id, status,
            attempts, next_attempt_at, last_error, scheduled_at, organization_address_id, internal_sender,
            delivery_mailbox_id, delivery_mailbox_address, requested_at, sending_right, record_module,
            record_id, draft_state)
          SELECT m.organization_id, ${row.id}, m.mailbox_id, m.id, ${row.status}, ${row.attempts}::int,
            ${row.nextAttemptAt}::timestamptz, ${row.lastError}, ${row.scheduledAt}::timestamptz,
            ${row.organizationAddressId ?? null}::uuid, ${row.internalSender ?? false},
            ${row.deliveryMailboxId ?? null}, ${row.deliveryMailboxAddress ?? null},
            ${row.requestedAt ?? null}::timestamptz, ${row.right?.kind ?? "email"},
            ${row.right?.module ?? null}, ${row.recordId ?? null}, ${row.draftState ?? null}
          FROM mail_messages m WHERE m.organization_id = ${row.organizationId}
            AND m.id = ${row.messageId} AND m.mailbox_id = ${row.mailboxId}
          ON CONFLICT (organization_id, id) DO UPDATE SET status = excluded.status,
            attempts = excluded.attempts, next_attempt_at = excluded.next_attempt_at,
            last_error = excluded.last_error, scheduled_at = excluded.scheduled_at,
            delivery_mailbox_id = coalesce(excluded.delivery_mailbox_id, o.delivery_mailbox_id),
            delivery_mailbox_address = coalesce(excluded.delivery_mailbox_address, o.delivery_mailbox_address)
            WHERE o.message_id = excluded.message_id
            AND o.organization_address_id IS NOT DISTINCT FROM excluded.organization_address_id
            AND o.internal_sender = excluded.internal_sender
          RETURNING *`,
        "",
      );
      if (stored) return outboxOf(stored);
      if (await this.findOutboxItem(row.organizationId, row.id))
        throw new ConflictError("An outbox item cannot move between messages.");
      throw new NotFoundError();
    },
    async findOutboxItem(organizationId, id) {
      const [row] = await rowsOf(
        organizationId,
        sql`SELECT * FROM mail_outbox WHERE organization_id = ${organizationId} AND id = ${id}`,
      );
      return row && outboxOf(row);
    },
    async outboxOfDraft(organizationId, draftState) {
      const rows = await rowsOf(
        organizationId,
        sql`SELECT * FROM mail_outbox WHERE organization_id = ${organizationId}
          AND draft_state = ${draftState} ORDER BY created_at, id`,
      );
      return rows.map(outboxOf);
    },
    async forgetDraftOf(organizationId, ids) {
      await rowsOf(
        organizationId,
        sql`UPDATE mail_outbox SET draft_state = NULL WHERE organization_id = ${organizationId}
          AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`,
      );
    },
    async moveOutboxItem(organizationId, id, from, change, planned) {
      const set = [
        sql`status = ${change.status}`,
        ...(change.attempts === undefined ? [] : [sql`attempts = ${change.attempts}`]),
        ...(change.lastError === undefined ? [] : [sql`last_error = ${change.lastError}`]),
        ...(change.deliveryMailboxId === undefined
          ? []
          : [sql`delivery_mailbox_id = ${change.deliveryMailboxId}`]),
        ...(change.deliveryMailboxAddress === undefined
          ? []
          : [sql`delivery_mailbox_address = ${change.deliveryMailboxAddress}`]),
        ...(change.scheduledAt === undefined
          ? []
          : [sql`scheduled_at = ${change.scheduledAt}::timestamptz`]),
        ...(change.requestedAt === undefined
          ? []
          : [sql`requested_at = ${change.requestedAt}::timestamptz`]),
      ];
      const [row] = await rowsOf(
        organizationId,
        sql`UPDATE mail_outbox SET ${sql.join(set, sql`, `)}
          WHERE organization_id = ${organizationId} AND id = ${id}
            AND (${sql.join(from.map(stateIs), sql` OR `)})
            ${
              planned === undefined
                ? sql``
                : sql`AND date_trunc('milliseconds', scheduled_at)
                    IS NOT DISTINCT FROM date_trunc('milliseconds', ${planned}::timestamptz)`
            }
          RETURNING *`,
      );
      return row && outboxOf(row);
    },
    async waiting(organizationId, { ownerUserId, limit, after }) {
      const start = after === undefined ? undefined : readPlace(after);
      const rows = await rowsOf(
        organizationId,
        sql`WITH waiting AS (
            SELECT o.id, o.message_id, ${dueAt} AS due FROM mail_outbox o
            JOIN mail_mailboxes b ON b.organization_id = o.organization_id AND b.id = o.mailbox_id
            WHERE o.organization_id = ${organizationId} AND o.status <> 'sent'
              AND b.owner_user_id::text = ${ownerUserId} AND ${waits}
          ), page AS (
            SELECT *, ${start ? sql`NULL::bigint` : sql`count(*) OVER ()`} AS total FROM waiting
            ${
              start
                ? sql`WHERE (due, id COLLATE "C") > (${start[0]}::timestamptz, ${start[1]})`
                : sql``
            }
            ORDER BY due, id COLLATE "C" LIMIT ${limit + 1}
          )
          SELECT m.*, to_jsonb(o) AS item, p.total, ${moment(sql`p.due`)} AS due
          FROM page p
          JOIN mail_outbox o ON o.organization_id = ${organizationId} AND o.id = p.id
          JOIN mail_messages m ON m.organization_id = ${organizationId} AND m.id = p.message_id
          ORDER BY p.due, p.id COLLATE "C"`,
      );
      const waiting = waitingOf(rows.slice(0, limit));
      return {
        waiting,
        next: rows.length > limit ? (waiting.at(-1)?.place ?? null) : null,
        total: start ? null : Number(rows[0]?.total ?? 0),
      };
    },
    async waitingOf(organizationId, messageIds) {
      const rows = await rowsOf(
        organizationId,
        sql`SELECT m.*, to_jsonb(o) AS item, ${moment(dueAt)} AS due FROM mail_outbox o
          JOIN mail_messages m ON m.organization_id = o.organization_id AND m.id = o.message_id
          WHERE o.organization_id = ${organizationId}
            AND o.message_id IN ${texts(messageIds)} AND ${waits}`,
      );
      return waitingOf(rows);
    },
  };
}

/**
 * Takes an erased person out of all mailboxes (ADR 0042): every message on one of their records or
 * with their address in it, as with drafts. Gives the files nobody refers to any more, for the
 * caller to delete once this is committed.
 */
export async function forgetInMail(
  tx: Transaction,
  orgId: string,
  gone: readonly { module: string; id: string }[],
  email: string,
): Promise<string[]> {
  const refs = JSON.stringify(
    gone.map(({ module, id }) => ({ module: module.toLowerCase(), recordId: id })),
  );
  const holds = (text: SQL) => sql`strpos(lower(${text}), ${email.toLowerCase()}) > 0`;
  const { rows } = await tx.execute(sql`
    WITH found AS (
      SELECT m.id, m.mailbox_id, m.body_ref, m.gmail_account, m.gmail_message_id,
        lower(btrim(m.gmail_mailbox_address)) AS address FROM mail_messages m
      WHERE m.organization_id = ${orgId} AND (
        EXISTS (SELECT FROM mail_links l WHERE l.organization_id = ${orgId}
          AND l.message_id = m.id AND (l.module, l.record_id) IN
            (SELECT x->>'module', x->>'recordId' FROM jsonb_array_elements(${refs}::jsonb) AS x))
        OR (${email} <> '' AND (
          ${holds(sql`concat_ws(' ', m.subject, m.summary, m.from_list, m.to_list, m.cc_list, m.bcc_list, m.reply_to_list)`)}
          OR EXISTS (SELECT FROM mail_bodies b WHERE b.organization_id = ${orgId}
            AND b.mailbox_id = m.mailbox_id AND b.ref = m.body_ref
            AND ${holds(sql`concat_ws(' ', b.body, b.body_html)`)}))))
    ), kept_away AS (
      -- A later synchronization must not bring the erased message back.
      INSERT INTO mail_receive_skips (organization_id, mailbox_id, account, message_key, mailbox_address)
      SELECT ${orgId}::uuid, mailbox_id, gmail_account, gmail_message_id, address FROM found
        WHERE gmail_message_id IS NOT NULL AND gmail_account IS NOT NULL
      ON CONFLICT DO NOTHING
    ), messages AS (
      DELETE FROM mail_messages m USING found f
      WHERE m.organization_id = ${orgId} AND m.id = f.id
    ), bodies AS (
      DELETE FROM mail_bodies b USING found f
      WHERE b.organization_id = ${orgId} AND b.mailbox_id = f.mailbox_id AND b.ref = f.body_ref
        AND NOT EXISTS (SELECT FROM mail_messages m WHERE m.organization_id = ${orgId}
          AND m.mailbox_id = b.mailbox_id AND m.body_ref = b.ref
          AND m.id NOT IN (SELECT id FROM found))
    )
    SELECT a.blob_id FROM mail_attachments a JOIN found f ON f.id = a.message_id
      WHERE a.organization_id = ${orgId} AND a.blob_id IS NOT NULL
    UNION SELECT i.blob_id FROM mail_body_images i
      JOIN found f ON f.mailbox_id = i.mailbox_id AND f.body_ref = i.ref
      WHERE i.organization_id = ${orgId}`);
  return rows.map((row) => String(row.blob_id));
}
