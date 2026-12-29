import { sql } from "drizzle-orm";
import { errorText, NotFoundError, ValidationError } from "../errors";
import {
  IMAGE_TYPES,
  isRecordFileId,
  MAX_FIELD_FILE_BYTES,
  type RecordFile,
} from "../records/files";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import type { BlobStore } from "./blob-store";
import {
  type BlobUpload,
  openContentBlob,
  releaseContentBlobs,
  storeContentBlob,
} from "./content-blobs";
import { FilePolicyError, resolveAllowedType } from "./file-policy";

/** Marks the ids of record files, so that the records holding one can be found by its text. */
const PREFIX = "file-";
/** A file that no record holds is kept this long: a form may be open that still names it. */
const UNUSED_FOR_HOURS = 24;
const SWEEP_INTERVAL_MS = 60 * 60 * 1000;

const rowId = (id: string): string | undefined =>
  isRecordFileId(id) ? id.slice(PREFIX.length) : undefined;

/** Refresh the sweep deadline in the same transaction that registers the running import. */
export async function keepImportRecordFiles(
  tx: Transaction,
  orgId: string,
  userId: string,
  ids: readonly string[],
): Promise<void> {
  const known = ids.flatMap((id) => rowId(id) ?? []);
  if (!known.length) return;
  await tx.execute(sql`
    update record_files set unused_since = now()
    where organization_id = ${orgId} and created_by = ${userId}
      and kiosk_run_id is null and unused_since is not null
      and id in (select value::uuid from jsonb_array_elements_text(${JSON.stringify(known)}::jsonb))
  `);
}

/** Stores one uploaded file; it belongs to the caller until a record names it. */
export async function uploadRecordFile(
  ctx: OrgContext,
  blobs: BlobStore,
  upload: Omit<BlobUpload, "maxBytes">,
  image: boolean,
  options?: { kioskRunId?: string },
): Promise<RecordFile> {
  if (upload.fileName.length > 255)
    throw new ValidationError({ file: [errorText("fileNameLong", "The file name is too long.")] });
  if (image) {
    let mediaType: string | undefined;
    try {
      ({ mediaType } = resolveAllowedType(upload));
    } catch (error) {
      if (!(error instanceof FilePolicyError)) throw error;
    }
    if (!mediaType || !IMAGE_TYPES.includes(mediaType))
      throw new ValidationError({
        file: [errorText("imageOnly", "Choose a JPG, PNG or GIF image.")],
      });
  }
  void sweep(ctx, blobs);
  const kioskRunId = options?.kioskRunId ?? null;
  return storeContentBlob(
    ctx,
    blobs,
    { ...upload, maxBytes: MAX_FIELD_FILE_BYTES },
    async (tx, blob) => {
      const { rows } = await tx.execute(sql`
        insert into record_files (organization_id, blob_id, name, created_by, kiosk_run_id)
        values (${ctx.orgId}, ${blob.id}, ${upload.fileName}, ${ctx.userId}, ${kioskRunId}) returning id`);
      const { id } = rows[0] as { id: string };
      return {
        id: PREFIX + id,
        name: upload.fileName,
        size: blob.size,
        type: blob.mediaType,
      };
    },
  );
}

/** The files among `ids` that the caller uploaded for a specific kiosk run. */
export async function uploadedKioskFiles(
  ctx: OrgContext,
  runId: string,
  ids: readonly string[],
): Promise<RecordFile[]> {
  const known = ids.flatMap((id) => rowId(id) ?? []);
  if (!known.length) return [];
  return withOrg(ctx, async (tx) => {
    const { rows } = await tx.execute(sql`
      update record_files f
      set unused_since = case when f.unused_since is null then null else now() end
      from content_blobs b
      where b.organization_id = f.organization_id and b.id = f.blob_id
        and f.organization_id = ${ctx.orgId} and f.created_by = ${ctx.userId}
        and f.kiosk_run_id = ${runId}
        and f.id in (${sql.join(
          known.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})
      returning f.id, f.name, b.byte_size, b.media_type`);
    return rows.map((row) => ({
      id: PREFIX + String(row.id),
      name: String(row.name),
      size: Number(row.byte_size),
      type: String(row.media_type),
    }));
  });
}

/** The files among `ids` that the caller uploaded, kept for the write that is about to name them. */
export async function uploadedRecordFiles(
  ctx: OrgContext,
  ids: readonly string[],
  forImport = false,
): Promise<RecordFile[]> {
  const known = ids.flatMap((id) => rowId(id) ?? []);
  if (!known.length) return [];
  return withOrg(ctx, async (tx) => {
    const { rows } = await tx.execute(sql`
      update record_files f
      set unused_since = case when f.unused_since is null then null else now() end
      from content_blobs b
      where b.organization_id = f.organization_id and b.id = f.blob_id
        and f.organization_id = ${ctx.orgId} and f.created_by = ${ctx.userId}
        ${forImport ? sql`and f.kiosk_run_id is null` : sql``}
        and f.id in (${sql.join(
          known.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})
      returning f.id, f.name, b.byte_size, b.media_type`);
    return rows.map((row) => ({
      id: PREFIX + String(row.id),
      name: String(row.name),
      size: Number(row.byte_size),
      type: String(row.media_type),
    }));
  });
}

/** The bytes of a file. The caller has checked that the reader may see a record that holds it. */
export async function openRecordFile(
  ctx: OrgContext,
  blobs: BlobStore,
  id: string,
): Promise<ReadableStream<Uint8Array>> {
  const row = rowId(id);
  const blob = row
    ? await withOrg(ctx, async (tx) => {
        const { rows } = await tx.execute(sql`select blob_id from record_files
          where organization_id = ${ctx.orgId} and id = ${row}`);
        return rows[0]?.blob_id as string | undefined;
      })
    : undefined;
  if (!blob) throw new NotFoundError();
  void sweep(ctx, blobs);
  return openContentBlob(ctx, blobs, blob);
}

const lastSweep = new Map<string, number>();

/**
 * Looks for files nothing uses, at most once an hour per organization. It reads all records, so
 * nobody waits for it; what goes wrong is only logged.
 */
async function sweep(ctx: OrgContext, blobs: BlobStore): Promise<void> {
  const now = Date.now();
  if (now - (lastSweep.get(ctx.orgId) ?? 0) < SWEEP_INTERVAL_MS) return;
  lastSweep.set(ctx.orgId, now);
  try {
    await sweepRecordFiles(ctx, blobs);
  } catch (error) {
    lastSweep.delete(ctx.orgId);
    console.error("Record file cleanup failed", error);
  }
}

/**
 * Notes which files are held by a record, also one in the recycle bin or in a removed field, or by
 * a wizard draft, a kiosk, or a running import, and deletes those that nothing has held for `hours`.
 */
export async function sweepRecordFiles(
  ctx: OrgContext,
  blobs: BlobStore,
  hours = UNUSED_FOR_HOURS,
): Promise<void> {
  const removed = await withOrg(ctx, (tx) => dropUnused(tx, ctx.orgId, hours));
  await releaseContentBlobs(ctx, blobs, removed);
}

async function dropUnused(tx: Transaction, orgId: string, hours: number): Promise<string[]> {
  const any = await tx.execute(
    sql`select 1 from record_files where organization_id = ${orgId} limit 1`,
  );
  if (!any.rows.length) return [];
  const { rows } = await tx.execute(sql`
    with holders as (
      select e.data::text as data from record_store_entries e
      where e.organization_id = ${orgId} and e.kind in ('record', 'deleted_record')
      union all
      select d.form_values::text from wizard_drafts d where d.organization_id = ${orgId}
      union all
      select r.state::text from kiosk_runs r
      where r.organization_id = ${orgId} and r.status in ('waiting', 'running')
        and r.updated_at > now() - interval '1 day'
    ), used as materialized (
      select distinct (regexp_matches(data, '"file-([0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})"',
        'g'))[1]::uuid as id
      from holders where data like '%"file-%'
      union
      select f.id
      from transfer_imports i
      cross join lateral jsonb_array_elements_text(i.source::jsonb->'imageIds') named(file_id)
      join record_files f on f.organization_id = i.organization_id and f.created_by = i.created_by
        and f.kiosk_run_id is null and f.id = substring(named.file_id from 6)::uuid
      where i.organization_id = ${orgId} and i.status = 'running'
    ), marked as (
      update record_files f
      set unused_since = case when u.id is null then now() end
      from record_files o left join used u on u.id = o.id
      where o.organization_id = ${orgId}
        and f.organization_id = o.organization_id and f.id = o.id
        and (u.id is null) = (o.unused_since is null)
    )
    delete from record_files f
    where f.organization_id = ${orgId}
      and f.unused_since < now() - make_interval(hours => ${hours}::int)
      and not exists (select 1 from used u where u.id = f.id)
    returning f.blob_id`);
  return rows.map((row) => row.blob_id as string);
}

/** Deletes files at once that no record or draft holds any more, for a person who was erased. */
export async function deleteRecordFiles(
  ctx: OrgContext,
  blobs: BlobStore,
  ids: readonly string[],
): Promise<void> {
  const rows = ids.flatMap((id) => rowId(id) ?? []);
  if (!rows.length) return;
  const { rows: gone } = await withOrg(ctx, (tx) =>
    tx.execute(sql`delete from record_files f where f.organization_id = ${ctx.orgId}
      and f.id::text in (select jsonb_array_elements_text(${JSON.stringify(rows)}::jsonb))
      and not exists (select 1 from record_store_entries e where e.organization_id = ${ctx.orgId}
        and e.kind in ('record', 'deleted_record') and e.data::text like '%"file-' || f.id || '"%')
      returning f.blob_id`),
  );
  await releaseContentBlobs(
    ctx,
    blobs,
    gone.map((row) => String(row.blob_id)),
  );
}
