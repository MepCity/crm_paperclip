import { sql } from "drizzle-orm";
import type { BlobStore } from "../attachments/blob-store";
import { NotFoundError } from "../errors";
import { systemOrgContext, withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { GOOGLE_OAUTH_TTL_SECONDS } from "./connectors/gmail/oauth";
import { emailImageIds } from "./email-html";
import type { MimeAttachment } from "./mime";
import { MAX_OUTBOUND_ATTACHMENT_BYTES, type MailSendRequest } from "./outbox";
import { createPostgresMailRepository } from "./postgres-repository";
import { TEMPLATE_IMAGES_MAX_BYTES } from "./template-files";

type MailActor = Pick<OrgContext, "orgId" | "userId">;

export async function saveGoogleAttempt(
  ctx: OrgContext,
  sessionId: string,
  stateHash: string,
  sealedVerifier: string,
  receiveEnabled: boolean,
) {
  await withOrg(ctx, (tx) =>
    tx.execute(sql`
    INSERT INTO mail_oauth_attempts (organization_id, user_id, session_id,
      state_hash, sealed_verifier, expires_at, receive_enabled)
    VALUES (${ctx.orgId}, ${ctx.userId}, ${sessionId}, ${stateHash}, ${sealedVerifier},
      now() + ${GOOGLE_OAUTH_TTL_SECONDS}::integer * interval '1 second', ${receiveEnabled})
    ON CONFLICT (organization_id, user_id) DO UPDATE SET session_id = excluded.session_id,
      state_hash = excluded.state_hash, sealed_verifier = excluded.sealed_verifier,
      expires_at = excluded.expires_at, receive_enabled = excluded.receive_enabled`),
  );
}

export async function consumeGoogleAttempt(
  ctx: OrgContext,
  sessionId: string,
  stateHash: string,
): Promise<{ verifier: string; receiveEnabled: boolean } | null> {
  const { rows } = await withOrg(ctx, (tx) =>
    tx.execute(sql`
    DELETE FROM mail_oauth_attempts
    WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}
      AND session_id = ${sessionId} AND state_hash = ${stateHash} AND expires_at > now()
    RETURNING sealed_verifier, receive_enabled`),
  );
  return rows[0]
    ? {
        verifier: String(rows[0].sealed_verifier),
        receiveEnabled: rows[0].receive_enabled === true,
      }
    : null;
}

/** Use the same organization lock as membership removal before installing a grant. */
export function withCurrentMailMember<T>(ctx: OrgContext, work: () => Promise<T>): Promise<T> {
  return withOrg(ctx, async (tx) => {
    await tx.execute(sql`SELECT id FROM organizations WHERE id = ${ctx.orgId} FOR NO KEY UPDATE`);
    const { rows } = await tx.execute(sql`SELECT user_id FROM memberships
      WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}`);
    if (!rows.length) throw new NotFoundError();
    return work();
  });
}

export async function mailboxLoginAddress(ctx: MailActor): Promise<string | null> {
  const { rows } = await withOrg(systemOrgContext(ctx.orgId), (tx) =>
    tx.execute(sql`
    SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id
    WHERE m.organization_id = ${ctx.orgId} AND m.user_id = ${ctx.userId}`),
  );
  return rows[0] ? String(rows[0].email).trim() : null;
}

/** A rejection from a send that raced with reconnection cannot expire the new grant. */
export async function markGoogleAccessExpired(
  organizationId: string,
  mailboxId: string,
  credentialRef: string,
) {
  await withOrg(systemOrgContext(organizationId), (tx) =>
    tx.execute(sql`
    UPDATE mail_mailboxes SET status = 'error', last_error = 'auth_revoked'
    WHERE organization_id = ${organizationId} AND id = ${mailboxId}
      AND credential_ref = ${credentialRef} AND status = 'connected'`),
  );
}

async function readFile(blobs: BlobStore, orgId: string, blobId: string, size: number) {
  const reader = (await blobs.read({ orgId, attachmentId: blobId })).getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > size) {
        await reader.cancel();
        throw new NotFoundError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (length !== size) throw new NotFoundError();
  return Buffer.concat(chunks, length);
}

/** Reads the copies retained by this message, even after its draft or template was discarded. */
export async function loadPostgresSendContent(request: MailSendRequest, blobs: BlobStore) {
  const { organizationId, mailboxId, messageId } = request;
  const repository = createPostgresMailRepository();
  const { content, rows, providerThreadId, providerAccount } = await withOrg(
    systemOrgContext(organizationId),
    async (tx) => {
      const message = await repository.findMessage(organizationId, messageId);
      if (!message || message.mailboxId !== mailboxId) throw new NotFoundError();
      const content = (await repository.contents(organizationId, [messageId])).get(messageId);
      const { rows } = await tx.execute(sql`
      SELECT a.id, a.name, b.id AS blob_id, b.byte_size, b.media_type, NULL::text AS content_id
      FROM mail_attachments a LEFT JOIN content_blobs b
        ON b.organization_id = a.organization_id AND b.id = a.blob_id AND b.state = 'ready'
      WHERE a.organization_id = ${organizationId} AND a.message_id = ${messageId}
        AND a.storage = 'stored'
      UNION ALL
      SELECT i.blob_id::text, i.name, b.id, b.byte_size, b.media_type, i.blob_id::text
      FROM mail_body_images i JOIN content_blobs b
        ON b.organization_id = i.organization_id AND b.id = i.blob_id AND b.state = 'ready'
      WHERE i.organization_id = ${organizationId} AND i.mailbox_id = ${mailboxId}
        AND i.ref = ${message.bodyRef}`);
      const thread =
        request.message.threadId && request.message.inReplyTo
          ? await tx.execute(sql`
        SELECT split_part(t.provider_thread_key, ':', 2) AS provider_id
        FROM mail_threads t JOIN mail_mailboxes b ON b.organization_id = t.organization_id
          AND b.id = t.mailbox_id
        WHERE t.organization_id = ${organizationId}
          AND t.mailbox_id = ${mailboxId} AND split_part(t.provider_thread_key, ':', 1) = b.receive_account::text
          AND (t.id = ${request.message.threadId} OR t.receive_thread_id = ${request.message.threadId})
        ORDER BY (t.provider_thread_key = (SELECT p.gmail_thread_key FROM mail_messages p
          WHERE p.organization_id = ${organizationId} AND p.mailbox_id = ${mailboxId}
            AND p.message_id_header = ${request.message.inReplyTo} AND p.folder <> 'draft'
          ORDER BY p.at DESC LIMIT 1)) DESC NULLS LAST, t.id LIMIT 1`)
          : null;
      const account = await tx.execute(sql`SELECT receive_account FROM mail_mailboxes
      WHERE organization_id = ${organizationId} AND id = ${mailboxId}`);
      return {
        content,
        rows,
        providerThreadId: thread?.rows[0]?.provider_id as string | undefined,
        providerAccount: account.rows[0]?.receive_account as string | undefined,
      };
    },
  );
  const inline = new Set(emailImageIds(content?.bodyHtml ?? ""));
  const files = new Map(rows.filter((row) => row.content_id === null).map((row) => [row.id, row]));
  const images = rows.filter((row) => inline.has(String(row.content_id)));
  const attachments: MimeAttachment[] = [];
  let total = 0;
  let inlineTotal = 0;
  for (const row of [...request.attachments.map(({ id }) => files.get(id)), ...images]) {
    if (!row?.blob_id) throw new NotFoundError();
    const size = Number(row.byte_size);
    if (row.content_id === null) total += size;
    else inlineTotal += size;
    if (total > MAX_OUTBOUND_ATTACHMENT_BYTES || inlineTotal > TEMPLATE_IMAGES_MAX_BYTES)
      throw new NotFoundError();
    attachments.push({
      filename: String(row.name),
      contentType: String(row.media_type),
      content: await readFile(blobs, organizationId, String(row.blob_id), size),
      ...(row.content_id === null ? {} : { contentId: String(row.content_id) }),
    });
  }
  return {
    text: request.message.bodyRef ? content?.body : undefined,
    html: content?.bodyHtml,
    attachments,
    ...(providerThreadId ? { providerThreadId } : {}),
    ...(providerAccount ? { providerAccount } : {}),
  };
}
