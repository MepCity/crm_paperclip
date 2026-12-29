import { sql } from "drizzle-orm";
import { closedModules } from "../access/team-setup";
import { loadedStore, openRecordStore } from "../records/fixture/open-store";
import { historyDefinitions } from "../records/fixture/picklist-history";
import { isPicklistHistoryModule } from "../records/picklist-history";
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
  label?: string;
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
  "inventory_templates",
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
    const name = String(row.module);
    if ((!deleted && row.kind !== "record") || (deleted && isPicklistHistoryModule(name))) {
      add(other, use);
      continue;
    }
    add(total, use);
    if (deleted) add(bin, use);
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
        UNION ALL
        SELECT 'inventory_templates', created_by::text, blob_id FROM inventory_template_files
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

/** Drafts and what lies in the mailboxes. A file several messages of a member share counts once. */
async function readMail(tx: Transaction, orgId: string): Promise<StorageReport["mail"]> {
  const { rows } = await tx.execute(sql`
    WITH parts AS (
      SELECT owner_user_id AS user_id, 1 AS count,
        octet_length(to_text) + octet_length(cc_text) + octet_length(bcc_text)
          + octet_length(subject) + octet_length(body_html)
          + coalesce(octet_length(request), 0) AS bytes
      FROM mail_drafts WHERE organization_id = ${orgId}
      UNION ALL
      SELECT o.owner_user_id, 1, octet_length(m.subject) + octet_length(m.summary)
        + octet_length(concat(m.from_list, m.to_list, m.cc_list, m.bcc_list))
      FROM mail_messages m JOIN mail_mailboxes o
        ON o.organization_id = m.organization_id AND o.id = m.mailbox_id
      WHERE m.organization_id = ${orgId}
      UNION ALL
      SELECT o.owner_user_id, 0, octet_length(t.body) + coalesce(octet_length(t.body_html), 0)
      FROM mail_bodies t JOIN mail_mailboxes o
        ON o.organization_id = t.organization_id AND o.id = t.mailbox_id
      WHERE t.organization_id = ${orgId}
      UNION ALL
      SELECT f.user_id, 0, b.byte_size FROM (
        SELECT d.owner_user_id AS user_id, a.blob_id FROM mail_draft_attachments a
          JOIN mail_drafts d ON d.organization_id = a.organization_id AND d.id = a.draft_id
          WHERE a.organization_id = ${orgId}
        UNION SELECT o.owner_user_id, a.blob_id FROM mail_attachments a
          JOIN mail_messages m ON m.organization_id = a.organization_id AND m.id = a.message_id
          JOIN mail_mailboxes o ON o.organization_id = m.organization_id AND o.id = m.mailbox_id
          WHERE a.organization_id = ${orgId} AND a.blob_id IS NOT NULL
        UNION SELECT o.owner_user_id, i.blob_id FROM mail_body_images i
          JOIN mail_mailboxes o ON o.organization_id = i.organization_id AND o.id = i.mailbox_id
          WHERE i.organization_id = ${orgId}
      ) f JOIN content_blobs b ON b.organization_id = ${orgId} AND b.id = f.blob_id
    )
    SELECT user_id, sum(count) AS count, coalesce(sum(bytes), 0) AS bytes
    FROM parts GROUP BY 1`);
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
    const store = loadedStore(ctx.orgId);
    const history = store && historyDefinitions(store.customization);
    const modules = data.modules.flatMap((item) => {
      const definition = history?.get(item.module);
      if (closed.has(definition?.parent ?? item.module)) return [];
      return [definition ? { ...item, label: definition.label } : item];
    });
    return {
      measuredAt: new Date().toISOString(),
      data: { ...data, modules },
      files: await readFiles(tx, ctx.orgId),
      mail: await readMail(tx, ctx.orgId),
    };
  });
}
