import type { createTenantDatabase, OrgTransaction } from "./tenancy";

type TenantDatabase = Pick<Awaited<ReturnType<typeof createTenantDatabase>>, "withOrg">;

/** One durable entry of an organization's record state; `json` is the encoded JSON text. */
export interface RecordStoreEntry {
  kind: string;
  module: string;
  key: string;
  json: string;
}
export interface StoredRecordEntry {
  kind: string;
  module: string;
  key: string;
  data: unknown;
}
export interface RecordStoreChanges {
  upserts: readonly RecordStoreEntry[];
  deletes: readonly { kind: string; module: string; key: string }[];
}

/** The stored revision moved: another process wrote, so the caller's memory is out of date. */
export class RecordStoreStaleError extends Error {
  override name = "RecordStoreStaleError";
}
/** The commit was sent but its answer was lost; the caller must reload to learn the outcome. */
export class RecordStoreUnknownOutcomeError extends Error {
  override name = "RecordStoreUnknownOutcomeError";
}

const CHUNK = 2_000;

async function upsert(
  tx: OrgTransaction,
  orgId: string,
  revision: number,
  entries: readonly RecordStoreEntry[],
) {
  for (let start = 0; start < entries.length; start += CHUNK) {
    const rows = entries.slice(start, start + CHUNK);
    await tx.query(
      `insert into record_store_entries
         (organization_id, kind, module, entry_key, data, created_revision, created_ordinal)
       select $1::uuid, e.kind, e.module, e.entry_key, e.data::jsonb, $2::bigint, $7::int + e.ordinal
       from unnest($3::text[], $4::text[], $5::text[], $6::text[])
         with ordinality as e(kind, module, entry_key, data, ordinal)
       on conflict (organization_id, kind, module, entry_key)
         do update set data = excluded.data, updated_at = now()`,
      [
        orgId,
        revision,
        rows.map((row) => row.kind),
        rows.map((row) => row.module),
        rows.map((row) => row.key),
        rows.map((row) => row.json),
        start,
      ],
    );
  }
}

/** Organization-scoped storage of the record engine's state (ADR 0020). */
export function createRecordStoreRepository(db: TenantDatabase) {
  return {
    /** Null when the organization was never initialized. */
    async load(
      orgId: string,
    ): Promise<{ revision: number; entries: readonly StoredRecordEntry[] } | null> {
      return db.withOrg({ orgId }, async (tx) => {
        // The share lock keeps a writer in another process from committing between both reads.
        const head = await tx.query<{ revision: string }>(
          "select revision from record_store_heads where organization_id = $1 for share",
          [orgId],
        );
        const revision = head.rows[0]?.revision;
        if (revision === undefined) return null;
        const entries = await tx.query<StoredRecordEntry & { [column: string]: unknown }>(
          `select kind, module, entry_key as key, data from record_store_entries
           where organization_id = $1 order by created_revision, created_ordinal`,
          [orgId],
        );
        return { revision: Number(revision), entries: entries.rows };
      });
    },

    /** Stores the first state of an organization; false when another caller was first. */
    async initialize(orgId: string, entries: readonly RecordStoreEntry[]): Promise<boolean> {
      return db.withOrg({ orgId }, async (tx) => {
        const head = await tx.query(
          `insert into record_store_heads (organization_id, revision) values ($1, 1)
           on conflict (organization_id) do nothing`,
          [orgId],
        );
        if (head.rowCount !== 1) return false;
        await upsert(tx, orgId, 1, entries);
        return true;
      });
    },

    /** Applies one commit on top of `revision`, all or nothing; returns the new revision. */
    async commit(orgId: string, revision: number, changes: RecordStoreChanges): Promise<number> {
      const next = revision + 1;
      let applied = false;
      try {
        return await db.withOrg({ orgId }, async (tx) => {
          const head = await tx.query(
            `update record_store_heads set revision = $3, updated_at = now()
             where organization_id = $1 and revision = $2`,
            [orgId, revision, next],
          );
          if (head.rowCount !== 1) throw new RecordStoreStaleError("Record state is out of date");
          for (let start = 0; start < changes.deletes.length; start += CHUNK) {
            const rows = changes.deletes.slice(start, start + CHUNK);
            await tx.query(
              `delete from record_store_entries stored
               using unnest($2::text[], $3::text[], $4::text[]) as gone(kind, module, entry_key)
               where stored.organization_id = $1 and stored.kind = gone.kind
                 and stored.module = gone.module and stored.entry_key = gone.entry_key`,
              [
                orgId,
                rows.map((row) => row.kind),
                rows.map((row) => row.module),
                rows.map((row) => row.key),
              ],
            );
          }
          await upsert(tx, orgId, next, changes.upserts);
          applied = true;
          return next;
        });
      } catch (error) {
        if (applied)
          throw new RecordStoreUnknownOutcomeError("Record commit outcome is unknown", {
            cause: error,
          });
        throw error;
      }
    },
  };
}
export type RecordStoreRepository = ReturnType<typeof createRecordStoreRepository>;
