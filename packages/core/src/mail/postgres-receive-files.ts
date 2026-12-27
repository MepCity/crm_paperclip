import { sql } from "drizzle-orm";
import {
  type BlobStore,
  FilePolicyError,
  openContentBlob,
  releaseContentBlobs,
  storeContentBlob,
} from "../attachments";
import { NotFoundError } from "../errors";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import type { createGmailConnector } from "./connectors/gmail/gmail-connector";
import { loadReceivingMailbox } from "./postgres-receive";
import { MAX_INBOUND_ATTACHMENT_BYTES, type MailMessage } from "./types";

type Connector = ReturnType<typeof createGmailConnector>;

export async function openMessageAttachment(
  ctx: OrgContext,
  blobs: BlobStore,
  authorize: () => Promise<MailMessage>,
  attachmentId: string,
  connector: () => Connector | null,
) {
  const message = await authorize();
  const key = sql`a.organization_id = ${ctx.orgId} AND a.message_id = ${message.id}
    AND a.id = ${attachmentId} AND a.storage = 'stored'`;
  const find = async (tx: Transaction) => {
    const { rows } = await tx.execute(sql`
      SELECT a.name, a.size, a.content_type, a.gmail_part, b.id AS blob_id, b.media_type,
        m.gmail_account, m.gmail_message_id
      FROM mail_attachments a JOIN mail_messages m ON m.organization_id = a.organization_id
        AND m.id = a.message_id
      LEFT JOIN content_blobs b ON b.organization_id = a.organization_id AND b.id = a.blob_id
        AND b.state = 'ready'
      WHERE ${key}`);
    return rows[0];
  };
  const file = await withOrg(ctx, find);
  if (!file) throw new NotFoundError();
  const stream = async (blobId: string, mediaType: string) => ({
    name: String(file.name),
    size: Number(file.size),
    mediaType,
    body: await openContentBlob(ctx, blobs, blobId),
  });
  if (file.blob_id) return stream(String(file.blob_id), String(file.media_type));
  if (
    !file.gmail_part ||
    !file.gmail_message_id ||
    Number(file.size) > MAX_INBOUND_ATTACHMENT_BYTES
  ) {
    throw new NotFoundError();
  }

  const gmail = connector();
  const box = gmail && (await loadReceivingMailbox(ctx.orgId, message.mailboxId));
  if (!gmail || !box || box.account !== file.gmail_account) throw new NotFoundError();
  let bytes: Buffer | null;
  try {
    bytes = await gmail.receiveAttachment(
      box,
      String(file.gmail_message_id),
      String(file.gmail_part),
      AbortSignal.timeout(25_000),
    );
  } catch {
    throw new NotFoundError();
  }
  if (!bytes || bytes.byteLength !== Number(file.size)) throw new NotFoundError();
  const uploaded = await storeContentBlob(
    ctx,
    blobs,
    {
      body: new Blob([new Uint8Array(bytes)]).stream(),
      fileName: String(file.name),
      mediaType:
        file.content_type === "application/octet-stream" ? undefined : String(file.content_type),
      expectedBytes: bytes.byteLength,
      maxBytes: MAX_INBOUND_ATTACHMENT_BYTES,
    },
    async (tx, blob) => {
      await authorize();
      const grant = await tx.execute(sql`SELECT id FROM mail_mailboxes
      WHERE organization_id = ${ctx.orgId} AND id = ${box.id} AND status = 'connected'
        AND credential_ref = ${box.credentialRef} AND receive_enabled FOR UPDATE`);
      if (!grant.rows.length) throw new NotFoundError();
      const result = await tx.execute(sql`UPDATE mail_attachments a SET blob_id = ${blob.id}
      WHERE ${key} AND a.blob_id IS NULL RETURNING id`);
      if (result.rows.length) return { id: blob.id, mediaType: blob.mediaType };
      const known = await find(tx);
      if (!known?.blob_id) throw new NotFoundError();
      return { id: String(known.blob_id), mediaType: String(known.media_type), release: blob.id };
    },
  ).catch(async (error: unknown) => {
    if (!(error instanceof FilePolicyError)) throw error;
    await withOrg(ctx, async (tx) => {
      await authorize();
      await tx.execute(sql`UPDATE mail_attachments a SET storage = 'not_stored', blob_ref = NULL,
        gmail_part = NULL WHERE ${key} AND a.blob_id IS NULL`);
    });
    throw new NotFoundError();
  });
  if (uploaded.release) await releaseContentBlobs(ctx, blobs, [uploaded.release]);
  return stream(uploaded.id, uploaded.mediaType);
}
