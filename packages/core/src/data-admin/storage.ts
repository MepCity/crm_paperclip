import { sql } from "drizzle-orm";
import { closedModules } from "../access/team-setup";
import { openRecordStore } from "../records/fixture/open-store";
import { type OrgContext, withOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";

/** What uses the storage of an organization, measured from what the database and the files hold. */
export interface StorageUse {
  count: number;
  bytes: number;
}
export interface OwnerUse extends StorageUse {
  /** Null for records nobody owns. */
  userId: string | null;
}
export interface ModuleUse extends StorageUse {
  module: string;
  /** Part of `count` and `bytes` that lies in the recycle bin. */
  bin: StorageUse;
  /** Largest first. */
  owners: OwnerUse[];
}
export const FILE_USES = [
  "record_attachments",
  "note_attachments",
  "field_images",
  "field_files",
  "documents",
  "email_templates",
  /** Uploads no record names any more; the sweep deletes them a day later. */
  "unused",
] as const;
export type FileUse = (typeof FILE_USES)[number];

export interface StorageReport {
  measuredAt: string;
  data: StorageUse & {
    /** Largest first; every module that holds something. */
    modules: ModuleUse[];
    bin: StorageUse;
    /** Change history, views, settings and links: stored too, but nobody's record. */
    other: StorageUse;
  };
  files: StorageUse & {
    uses: (StorageUse & { use: FileUse })[];
    /** Attachments of records in the recycle bin; part of the numbers above. */
    bin: StorageUse;
    users: OwnerUse[];
  };
  /** Unsent messages and their attachments: the only mail the application itself stores. */
  mail: StorageUse & { users: OwnerUse[] };
}

export const OWNERS_SHOWN = 25;

type Row = Record<string, unknown>;
const none = (): StorageUse => ({ count: 0, bytes: 0 });
const add = (sum: StorageUse, use: StorageUse) => {
  sum.count += use.count;
  sum.bytes += use.bytes;
};
const useOf = (row: Row): StorageUse => ({ count: Number(row.count), bytes: Number(row.bytes) });
const largest = <T extends StorageUse>(items: Iterable<T>) =>
  [...items].sort((a, b) => b.bytes - a.bytes || b.count - a.count);

function byOwner(uses: Iterable<OwnerUse>): OwnerUse[] {
  const owners = new Map<string | null, OwnerUse>();
  for (const use of uses) {
    const known = owners.get(use.userId);
    if (known) add(known, use);
    else owners.set(use.userId, { ...use });
  }
  return largest(owners.values());
}

/**
 * The size of a row is that of its content as the database keeps it. Grouped in the database, so
 * the process neither reads nor holds the rows.
 */
async function readData(tx: Transaction, orgId: string): Promise<StorageReport["data"]> {
  const { rows } = await tx.execute(sql`
    SELECT kind, module,
      CASE WHEN kind IN ('record', 'deleted_record')
        AND jsonb_typeof(data #> '{fields,Owner}') = 'string'
        THEN data #>> '{fields,Owner}' END AS owner,
      count(*) AS count, sum(pg_column_size(data)) AS bytes
    FROM record_store_entries WHERE organization_id = ${orgId}
    GROUP BY 1, 2, 3`);
  const modules = new Map<string, ModuleUse>();
  const total = none();
  const bin = none();
  const other = none();
  for (const row of rows as Row[]) {
    const use = useOf(row);
    const deleted = row.kind === "deleted_record";
    if (!deleted && row.kind !== "record") {
      add(other, use);
      continue;
    }
    add(total, use);
    if (deleted) add(bin, use);
    const name = String(row.module);
    const module = modules.get(name) ?? { module: name, ...none(), bin: none(), owners: [] };
    modules.set(name, module);
    add(module, use);
    if (deleted) add(module.bin, use);
    module.owners.push({ userId: row.owner === null ? null : String(row.owner), ...use });
  }
  for (const module of modules.values())
    module.owners = byOwner(module.owners).slice(0, OWNERS_SHOWN);
  return { ...total, modules: largest(modules.values()), bin, other };
}

async function readFiles(tx: Transaction, orgId: string): Promise<StorageReport["files"]> {
  // Records that were merged can share one stored file; it takes its place only once.
  const attachments = await tx.execute(sql`
    SELECT use, user_id, deleted, count(*) AS count, sum(size) AS bytes FROM (
      SELECT DISTINCT ON (data #>> '{fields,$storage_key}')
        CASE WHEN data #>> '{fields,Parent_Id,module}' = 'Notes'
          THEN 'note_attachments' ELSE 'record_attachments' END AS use,
        data #>> '{fields,Created_By}' AS user_id,
        kind = 'deleted_record' AS deleted,
        CASE WHEN data #>> '{fields,Size}' ~ '^[0-9]{1,15}$'
          THEN (data #>> '{fields,Size}')::bigint ELSE 0 END AS size
      FROM record_store_entries
      WHERE organization_id = ${orgId} AND kind IN ('record', 'deleted_record')
        AND module = 'Attachments' AND data #>> '{fields,$storage_key}' IS NOT NULL
      ORDER BY data #>> '{fields,$storage_key}', kind DESC) files
    GROUP BY 1, 2, 3`);
  const blobs = await tx.execute(sql`
    SELECT use, user_id, false AS deleted, count(*) AS count, sum(byte_size) AS bytes FROM (
      SELECT DISTINCT ON (blob_id) use, user_id, blob_id FROM (
        SELECT CASE WHEN f.unused_since IS NOT NULL THEN 'unused'
            WHEN b.media_type LIKE 'image/%' THEN 'field_images' ELSE 'field_files' END AS use,
          f.created_by::text AS user_id, f.blob_id
        FROM record_files f JOIN content_blobs b
          ON b.organization_id = f.organization_id AND b.id = f.blob_id
        WHERE f.organization_id = ${orgId}
        UNION ALL
        SELECT 'documents', created_by::text, blob_id FROM document_versions
        WHERE organization_id = ${orgId}
        UNION ALL
        SELECT 'email_templates', created_by::text, blob_id FROM email_template_files
        WHERE organization_id = ${orgId}
      ) held ORDER BY blob_id, use, user_id
    ) files
    JOIN content_blobs b ON b.organization_id = ${orgId} AND b.id = files.blob_id AND b.state = 'ready'
    GROUP BY 1, 2, 3`);
  const total = none();
  const bin = none();
  const uses = new Map(FILE_USES.map((use) => [use, { use, ...none() }]));
  const users: OwnerUse[] = [];
  for (const row of [...attachments.rows, ...blobs.rows] as Row[]) {
    const size = useOf(row);
    add(total, size);
    if (row.deleted) add(bin, size);
    const use = uses.get(row.use as FileUse);
    if (use) add(use, size);
    users.push({ userId: row.user_id === null ? null : String(row.user_id), ...size });
  }
  return { ...total, uses: [...uses.values()], bin, users: byOwner(users) };
}

async function readMail(tx: Transaction, orgId: string): Promise<StorageReport["mail"]> {
  const { rows } = await tx.execute(sql`
    SELECT d.owner_user_id AS user_id, count(*) AS count,
      sum(octet_length(d.to_text) + octet_length(d.cc_text) + octet_length(d.bcc_text)
        + octet_length(d.subject) + octet_length(d.body_html) + coalesce(a.bytes, 0)) AS bytes
    FROM mail_drafts d
    LEFT JOIN LATERAL (
      SELECT sum(b.byte_size) AS bytes FROM mail_draft_attachments f
      JOIN content_blobs b ON b.organization_id = f.organization_id AND b.id = f.blob_id
      WHERE f.organization_id = d.organization_id AND f.draft_id = d.id
    ) a ON true
    WHERE d.organization_id = ${orgId} GROUP BY 1`);
  const users = largest(
    (rows as Row[]).map((row) => ({ userId: String(row.user_id), ...useOf(row) })),
  );
  const total = none();
  for (const user of users) add(total, user);
  return { ...total, users };
}

/** Kept while the records stay as they are: only this part grows with them. */
const measured = new Map<string, { revision: string; data: StorageReport["data"] }>();

/** The caller has checked the right to data management. */
export async function readStorage(ctx: OrgContext): Promise<StorageReport> {
  // An organization nobody has opened yet gets its first records now.
  await openRecordStore(ctx);
  return withOrg(ctx, async (tx) => {
    const head = await tx.execute(
      sql`SELECT revision FROM record_store_heads WHERE organization_id = ${ctx.orgId}`,
    );
    const revision = String(head.rows[0]?.revision ?? "0");
    const known = measured.get(ctx.orgId);
    const data = known?.revision === revision ? known.data : await readData(tx, ctx.orgId);
    measured.set(ctx.orgId, { revision, data });
    const closed = await closedModules(ctx);
    return {
      measuredAt: new Date().toISOString(),
      data: { ...data, modules: data.modules.filter(({ module }) => !closed.has(module)) },
      files: await readFiles(tx, ctx.orgId),
      mail: await readMail(tx, ctx.orgId),
    };
  });
}
