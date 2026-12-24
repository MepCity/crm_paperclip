import { randomUUID } from "node:crypto";
import { type SQL, sql } from "drizzle-orm";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import type { BlobStore } from "./blob-store";
import { FilePolicyError } from "./file-policy";

/** Unfinished uploads and deletions older than this are cleaned up by the next caller. */
const ABANDONED_AFTER_MINUTES = 60;
const SWEEP_INTERVAL_MS = 60 * 60 * 1000;

export interface StoredBlob {
  id: string;
  size: number;
  mediaType: string;
}

export interface BlobUpload {
  body: ReadableStream<Uint8Array>;
  fileName: string;
  mediaType?: string;
  maxBytes: number;
  /** Declared length; a shorter or longer body is an interrupted upload. */
  expectedBytes?: number;
}

/** Nothing in the application refers to the blob any more. */
const unreferenced = sql`not exists (
    select 1 from document_versions v
    where v.organization_id = b.organization_id and v.blob_id = b.id
  ) and not exists (
    select 1 from mail_draft_attachments a
    where a.organization_id = b.organization_id and a.blob_id = b.id
  ) and not exists (
    select 1 from mail_attachments a
    where a.organization_id = b.organization_id and a.blob_id = b.id
  ) and not exists (
    select 1 from mail_body_images i
    where i.organization_id = b.organization_id and i.blob_id = b.id
  ) and not exists (
    select 1 from email_template_files f
    where f.organization_id = b.organization_id and f.blob_id = b.id
  ) and not exists (
    select 1 from inventory_template_files f
    where f.organization_id = b.organization_id and f.blob_id = b.id
  ) and not exists (
    select 1 from record_files f
    where f.organization_id = b.organization_id and f.blob_id = b.id
  )`;

/** Removes the bytes first and the row last, so an interruption leaves the row for a retry. */
async function purge(ctx: OrgContext, blobs: BlobStore, which: SQL): Promise<void> {
  const rows = await withOrg(ctx, async (tx) => {
    const result = await tx.execute(sql`
      update content_blobs b set state = 'purging'
      where b.organization_id = ${ctx.orgId} and (${which}) and ${unreferenced}
      returning b.id`);
    return result.rows as { id: string }[];
  });
  for (const { id } of rows) {
    await blobs.delete({ orgId: ctx.orgId, attachmentId: id });
    await withOrg(ctx, (tx) =>
      tx.execute(sql`delete from content_blobs
        where organization_id = ${ctx.orgId} and id = ${id} and state = 'purging'`),
    );
  }
}

const lastSweep = new Map<string, number>();

/** Finishes what an earlier crash interrupted; at most once an hour per organization. */
async function sweep(ctx: OrgContext, blobs: BlobStore): Promise<void> {
  const now = Date.now();
  if (now - (lastSweep.get(ctx.orgId) ?? 0) < SWEEP_INTERVAL_MS) return;
  lastSweep.set(ctx.orgId, now);
  try {
    await sweepAbandonedBlobs(ctx, blobs);
  } catch (error) {
    lastSweep.delete(ctx.orgId);
    console.error("Blob cleanup failed", error);
  }
}

export async function sweepAbandonedBlobs(
  ctx: OrgContext,
  blobs: BlobStore,
  olderThanMinutes = ABANDONED_AFTER_MINUTES,
): Promise<void> {
  await purge(
    ctx,
    blobs,
    sql`b.created_at < now() - make_interval(mins => ${olderThanMinutes}::int)`,
  );
}

/** Deletes the bytes of blobs whose last reference was just removed. Never throws: the row stays. */
export async function releaseContentBlobs(
  ctx: OrgContext,
  blobs: BlobStore,
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  try {
    await purge(
      ctx,
      blobs,
      sql`b.id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`,
    );
  } catch (error) {
    console.error("Blob cleanup failed", error);
  }
}

/**
 * Stores uploaded bytes and publishes them together with `commit`, which must create the row that
 * refers to the blob. Any failure, in the stream or in `commit`, leaves neither row nor bytes.
 */
export async function storeContentBlob<T>(
  ctx: OrgContext,
  blobs: BlobStore,
  upload: BlobUpload,
  commit: (tx: Transaction, blob: StoredBlob) => Promise<T>,
): Promise<T> {
  // A body that says it is too large is refused before any of it is stored.
  if (upload.expectedBytes !== undefined && upload.expectedBytes > upload.maxBytes) {
    throw new FilePolicyError("too_large", "File exceeds the size limit");
  }
  await sweep(ctx, blobs);
  const id = randomUUID();
  const key = { orgId: ctx.orgId, attachmentId: id };
  await withOrg(ctx, (tx) =>
    tx.execute(
      sql`insert into content_blobs (organization_id, id, state) values (${ctx.orgId}, ${id}, 'pending')`,
    ),
  );
  try {
    const staged = await blobs.stage(
      key,
      upload.body,
      { maxBytes: upload.maxBytes },
      { fileName: upload.fileName, mediaType: upload.mediaType || undefined },
    );
    if (upload.expectedBytes !== undefined && upload.expectedBytes !== staged.size) {
      throw new FilePolicyError("malformed", "The upload was interrupted");
    }
    await blobs.publish(key);
    return await withOrg(ctx, async (tx) => {
      const ready = await tx.execute(sql`
        update content_blobs set state = 'ready', byte_size = ${staged.size},
          sha256 = ${staged.sha256}, media_type = ${staged.mediaType}
        where organization_id = ${ctx.orgId} and id = ${id} and state = 'pending' returning id`);
      if (ready.rows.length !== 1) throw new Error("The upload was cleaned up before it finished");
      return commit(tx, { id, size: staged.size, mediaType: staged.mediaType });
    });
  } catch (error) {
    // A commit whose answer was lost is kept: the row is then referenced.
    await releaseContentBlobs(ctx, blobs, [id]);
    throw error;
  }
}

export function openContentBlob(
  ctx: OrgContext,
  blobs: BlobStore,
  id: string,
): Promise<ReadableStream<Uint8Array>> {
  return blobs.read({ orgId: ctx.orgId, attachmentId: id });
}
