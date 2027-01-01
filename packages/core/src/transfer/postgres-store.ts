import { type SQL, sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { keepImportRecordFiles } from "../attachments/record-files";
import { systemOrgContext, withOrg, withReservedOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";
import { searchKey } from "../text";
import {
  filesOverBudget,
  type ImportPart,
  ImportTakenOverError,
  type ImportWriter,
  type TransferEntry,
  type TransferQuery,
  type TransferStore,
} from "./store";
import type { ExportJob, ImportJob, RefusedRows } from "./types";

const dialect = new PgDialect();
type Row = Record<string, unknown>;
type Org = { orgId: string };
const json = (value: unknown) => sql`${JSON.stringify(value)}::jsonb`;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const list = (ids: readonly string[]) =>
  sql`(SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`;

const db = <T>({ orgId }: Org, work: (tx: Transaction) => Promise<T>) =>
  withOrg(systemOrgContext(orgId), work);
/** For what a unit of record writes waits for: it must not need a connection a request holds. */
const reserved = <T>({ orgId }: Org, work: (tx: Transaction) => Promise<T>) =>
  withReservedOrg(systemOrgContext(orgId), work);

const visible = ({ orgId }: Org, { since, userId }: TransferQuery) => sql`
  organization_id = ${orgId} AND created_at > ${since.toISOString()}
  ${userId === undefined ? sql`` : sql`AND created_by = ${userId}`}`;
const baseOf = (row: Row) => ({
  id: String(row.id),
  module: String(row.module) as ImportJob["module"],
  fileName: String(row.file_name),
  // The name is looked up when it is shown, so that it is stored in one place only.
  createdBy: { id: String(row.created_by), name: "" },
  createdAt: new Date(String(row.created_at)).toISOString(),
});
const busy = (row: Row, { now }: TransferQuery) =>
  row.busy_until !== null && new Date(String(row.busy_until)).getTime() > now.getTime();

const importOf = (row: Row, query: TransferQuery): TransferEntry<ImportJob> => {
  const working = busy(row, query);
  const status = row.status as ImportJob["status"];
  // What a running import stored in advance is not a result yet.
  const done = status !== "running" && status !== "failed" ? true : row.settled === true;
  return {
    job: {
      ...baseOf(row),
      status,
      ...(row.code === null ? {} : { code: row.code as NonNullable<ImportJob["code"]> }),
      counts: done
        ? (row.counts as ImportJob["counts"])
        : { created: 0, updated: 0, skipped: 0, errors: 0 },
      undoable: done && row.undoable === true && !working,
      ...(done && row.refused_kept === true ? { refusedKept: true } : {}),
      rows: done ? (row.results as ImportJob["rows"]) : [],
    },
    silent:
      (status === "running" && !working) ||
      (row.code === "interrupted" && row.result !== null && row.settled !== true),
    ...(row.partial === true ? { partial: true } : {}),
  };
};
const exportOf = (row: Row, query: TransferQuery): TransferEntry<ExportJob> => ({
  job: {
    ...baseOf(row),
    scope: row.scope as ExportJob["scope"],
    request: row.request as ExportJob["request"],
    status: row.status as ExportJob["status"],
    ...(row.code === null ? {} : { code: row.code as NonNullable<ExportJob["code"]> }),
    rowCount: Number(row.row_count),
    file: row.file as ExportJob["file"],
  },
  silent: row.status === "running" && !busy(row, query),
});
/** Everything but the refused rows, which can be large and are read on their own. */
const IMPORT = sql.raw(
  `id, module, file_name, created_by, created_at, busy_until, status, code, result, settled,
   counts, results, undoable, refused IS NOT NULL AS refused_kept, progress IS NOT NULL AS partial`,
);
const NEWEST = sql`ORDER BY created_at DESC, added_at DESC`;

/** The history of transfers in `transfer_imports` and `transfer_exports` (ADR 0020). */
export function createPostgresTransferStore(): TransferStore {
  const update = (org: Org, id: string, set: SQL, when: SQL = sql`true`) =>
    db(org, (tx) =>
      tx.execute(sql`
        UPDATE transfer_imports SET ${set}
        WHERE organization_id = ${org.orgId} AND id = ${id} AND ${when}`),
    );
  /** A change by the one who runs the import; in its own transaction when it brings one. */
  const step = async (org: Org, id: string, set: SQL, writer?: ImportWriter) => {
    const change = sql`
      UPDATE transfer_imports SET ${set}
      WHERE organization_id = ${org.orgId} AND id = ${id}
        ${writer ? sql`AND attempt = ${writer.attempt} AND status = 'running'` : sql``}`;
    const { sql: text, params } = dialect.sqlToQuery(change);
    const { rowCount } = writer?.tx
      ? await writer.tx.query(text, params)
      : await reserved(org, (tx) => tx.execute(change));
    if (writer && !rowCount) throw new ImportTakenOverError();
  };
  return {
    async addImport(org, job, until, imageIds) {
      await db(org, async (tx) => {
        if (imageIds?.length)
          await keepImportRecordFiles(tx, org.orgId, job.createdBy.id, imageIds);
        await tx.execute(sql`
          INSERT INTO transfer_imports
            (organization_id, id, module, file_name, created_by, created_at, busy_until, source)
          VALUES (${org.orgId}, ${job.id}, ${job.module}, ${job.fileName}, ${job.createdBy.id},
            ${job.createdAt}, ${until.toISOString()},
            ${imageIds?.length ? JSON.stringify({ imageIds }) : null})`);
      });
    },
    async prepareImport(org, job, createdIds, refused, writer) {
      await step(
        org,
        job.id,
        sql`result = ${job.status}, counts = ${json(job.counts)}, results = ${json(job.rows)},
          created_ids = ${json(createdIds)}, undoable = ${job.undoable},
          refused = ${
            // Without its file somebody was erased meanwhile, who may be in these rows.
            writer
              ? sql`CASE WHEN source IS NULL THEN NULL ELSE ${refused ? JSON.stringify(refused) : null} END`
              : refused
                ? JSON.stringify(refused)
                : null
          }`,
        writer,
      );
    },
    async storePart(org, id, part, writer, source) {
      await step(
        org,
        id,
        sql`previous = CASE WHEN (progress->>'part')::int < ${part.part}
            THEN progress ELSE previous END,
          progress = ${json(part)} ${source === undefined ? sql`` : sql`, source = ${source}`}`,
        writer,
      );
    },
    async claimImport(org, id, now, until) {
      const { rows } = await db(org, (tx) =>
        tx.execute(sql`
          UPDATE transfer_imports SET busy_until = ${until.toISOString()}, attempt = attempt + 1
          WHERE organization_id = ${org.orgId} AND id = ${id} AND status = 'running'
            AND progress IS NOT NULL AND busy_until <= ${now.toISOString()}
          RETURNING attempt, source, progress, previous`),
      );
      const [row] = rows as Row[];
      return row
        ? {
            attempt: Number(row.attempt),
            progress: row.progress as ImportPart,
            ...(row.source === null ? {} : { source: String(row.source) }),
            ...(row.previous === null ? {} : { previous: row.previous as ImportPart }),
          }
        : null;
    },
    async releaseImport(org, id, attempt, now) {
      await update(
        org,
        id,
        sql`busy_until = ${now.toISOString()}`,
        sql`status = 'running' AND attempt = ${attempt}`,
      );
    },
    async completeImport(org, id, code) {
      await update(
        org,
        id,
        sql`status = result, settled = true, code = ${code ?? null}, busy_until = NULL,
          source = NULL, progress = NULL, previous = NULL`,
        // A process that was only slow may have been taken for a dead one.
        sql`result IS NOT NULL AND NOT settled`,
      );
    },
    async failImport(org, id, code) {
      await update(
        org,
        id,
        sql`status = 'failed', code = ${code}, busy_until = NULL,
          source = NULL, progress = NULL, previous = NULL`,
        sql`status = 'running'`,
      );
    },
    async imports(org, query) {
      const { rows } = await db(org, (tx) =>
        tx.execute(
          sql`SELECT ${IMPORT} FROM transfer_imports WHERE ${visible(org, query)} ${NEWEST}`,
        ),
      );
      return (rows as Row[]).map((row) => importOf(row, query));
    },
    async import(org, id, query) {
      if (!UUID.test(id)) return undefined;
      const { rows } = await db(org, (tx) =>
        tx.execute(
          sql`SELECT ${IMPORT} FROM transfer_imports WHERE ${visible(org, query)} AND id = ${id}`,
        ),
      );
      return rows[0] && importOf(rows[0] as Row, query);
    },
    async refusedRows(org, id, query) {
      if (!UUID.test(id)) return undefined;
      const { rows } = await db(org, (tx) =>
        tx.execute(sql`SELECT refused FROM transfer_imports
          WHERE ${visible(org, query)} AND id = ${id} AND settled`),
      );
      const refused = (rows as Row[])[0]?.refused;
      return typeof refused === "string" ? (JSON.parse(refused) as RefusedRows) : undefined;
    },
    async loseRefusedRows(org, modules) {
      await db(org, (tx) =>
        tx.execute(sql`UPDATE transfer_imports SET refused = NULL, source = NULL
          WHERE organization_id = ${org.orgId} AND num_nonnulls(refused, source) > 0 AND module IN
            (SELECT jsonb_array_elements_text(${JSON.stringify(modules)}::jsonb))`),
      );
    },
    async createdIds(org, id) {
      const { rows } = await db(org, (tx) =>
        tx.execute(sql`
          SELECT created_ids FROM transfer_imports
          WHERE organization_id = ${org.orgId} AND id = ${id} AND settled AND undoable`),
      );
      return rows[0] ? (rows[0].created_ids as string[]) : null;
    },
    async claimUndo(org, id, now, until) {
      const { rows } = await db(org, (tx) =>
        tx.execute(sql`
          UPDATE transfer_imports SET busy_until = ${until.toISOString()}
          WHERE organization_id = ${org.orgId} AND id = ${id} AND settled AND undoable
            AND (busy_until IS NULL OR busy_until <= ${now.toISOString()})
          RETURNING created_ids`),
      );
      return rows[0] ? (rows[0].created_ids as string[]) : null;
    },
    async endUndo(org, id, undone) {
      await update(
        org,
        id,
        undone
          ? sql`status = 'undone', undoable = false, created_ids = '[]', busy_until = NULL`
          : sql`busy_until = NULL`,
      );
    },
    async addExport(org, job, columns, until) {
      await db(org, (tx) =>
        tx.execute(sql`
          INSERT INTO transfer_exports (organization_id, id, module, file_name, scope, request,
            columns, created_by, created_at, busy_until)
          VALUES (${org.orgId}, ${job.id}, ${job.module}, ${job.fileName}, ${json(job.scope)},
            ${json(job.request)}, ${json(columns)}, ${job.createdBy.id}, ${job.createdAt},
            ${until.toISOString()})`),
      );
    },
    async completeExport(org, id, { rowCount, bytes }, budget) {
      return db(org, async (tx) => {
        const finished = await tx.execute(sql`
          UPDATE transfer_exports SET status = 'completed', code = NULL, row_count = ${rowCount},
            file = 'stored', file_bytes = ${bytes}, finished_at = clock_timestamp(),
            busy_until = NULL
          WHERE organization_id = ${org.orgId} AND id = ${id} AND status = 'running'`);
        if (!finished.rowCount) return null;
        const { rows } = await tx.execute(sql`
          SELECT id, file_bytes FROM transfer_exports
          WHERE organization_id = ${org.orgId} AND file = 'stored'
          ORDER BY finished_at DESC, id DESC FOR UPDATE`);
        const over = filesOverBudget(
          (rows as Row[]).map((row) => ({ id: String(row.id), bytes: Number(row.file_bytes) })),
          budget,
        );
        if (over.length)
          await tx.execute(sql`
            UPDATE transfer_exports SET file = 'dropped'
            WHERE organization_id = ${org.orgId} AND id IN ${list(over)}`);
        return over;
      });
    },
    async failExport(org, id, code) {
      await db(org, (tx) =>
        tx.execute(sql`
          UPDATE transfer_exports SET status = 'failed', code = ${code}, busy_until = NULL
          WHERE organization_id = ${org.orgId} AND id = ${id} AND status = 'running'`),
      );
    },
    async removeExport(org, id) {
      await db(org, (tx) =>
        tx.execute(
          sql`DELETE FROM transfer_exports WHERE organization_id = ${org.orgId} AND id = ${id}`,
        ),
      );
    },
    async exports(org, query) {
      const { rows } = await db(org, (tx) =>
        tx.execute(sql`SELECT * FROM transfer_exports WHERE ${visible(org, query)} ${NEWEST}`),
      );
      return (rows as Row[]).map((row) => exportOf(row, query));
    },
    async export(org, id, query) {
      if (!UUID.test(id)) return undefined;
      const { rows } = await db(org, (tx) =>
        tx.execute(sql`SELECT * FROM transfer_exports WHERE ${visible(org, query)} AND id = ${id}`),
      );
      const [row] = rows as Row[];
      return row && { ...exportOf(row, query), columns: row.columns as string[] };
    },
    async loseFiles(org, which, state) {
      const meant =
        "ids" in which
          ? sql`id IN ${list(which.ids)}`
          : sql`module IN (SELECT jsonb_array_elements_text(${JSON.stringify(which.modules)}::jsonb))`;
      const { rows } = await db(org, async (tx) => {
        if ("modules" in which)
          await tx.execute(sql`
            UPDATE transfer_exports SET status = 'failed', code = 'erased', busy_until = NULL
            WHERE organization_id = ${org.orgId} AND status = 'running' AND ${meant}`);
        return tx.execute(sql`
          UPDATE transfer_exports SET file = ${state}
          WHERE organization_id = ${org.orgId} AND file = 'stored' AND ${meant} RETURNING id`);
      });
      return rows.map((row) => String(row.id));
    },
    async renew(org, kind, id, until) {
      const table = kind === "import" ? sql`transfer_imports` : sql`transfer_exports`;
      await reserved(org, (tx) =>
        tx.execute(sql`
          UPDATE ${table} SET busy_until = ${until.toISOString()}
          WHERE organization_id = ${org.orgId} AND id = ${id} AND busy_until IS NOT NULL`),
      );
    },
    async expire(org, since, exportsSince) {
      await db(org, async (tx) => {
        await tx.execute(sql`DELETE FROM transfer_imports
          WHERE organization_id = ${org.orgId} AND created_at <= ${since.toISOString()}`);
        await tx.execute(sql`DELETE FROM transfer_exports
          WHERE organization_id = ${org.orgId} AND created_at <= ${exportsSince.toISOString()}`);
        await tx.execute(sql`UPDATE transfer_exports SET file = 'expired'
          WHERE organization_id = ${org.orgId} AND created_at <= ${since.toISOString()}
            AND file = 'stored'`);
      });
    },
  };
}

/** File names are often written without spaces, capitals or accents: `sukru_isik.csv`. */
const nameKey = (text: string) =>
  searchKey(text)
    .replace(/[^\p{L}\p{N}@]+/gu, " ")
    .trim();

/**
 * Takes an erased person out of the history (ADR 0042). A file of any module can name them, so every
 * export file of the organization goes; its bytes are removed by the next `clean`. So do the rows
 * that imports did not take, and the file of an import that is under way: it ends with the rows it
 * has if its process does not live to finish it. The lines stay, without a file or view name that
 * names the person.
 */
export async function forgetInTransfers(
  tx: Transaction,
  orgId: string,
  gone: readonly { id: string }[],
  words: readonly string[],
) {
  const ids = JSON.stringify(gone.map(({ id }) => id));
  const without = (value: SQL) => sql`(SELECT coalesce(jsonb_agg(x), '[]'::jsonb)
    FROM jsonb_array_elements_text(${value}) AS x
    WHERE x NOT IN (SELECT jsonb_array_elements_text(${ids}::jsonb)))`;
  const wanted = words.map(nameKey).filter(Boolean);
  const names = (text: unknown) =>
    typeof text === "string" && wanted.some((word) => nameKey(text).includes(word));
  const { rows } = await tx.execute(sql`
    SELECT id, file_name, scope->>'name' AS view FROM transfer_exports
      WHERE organization_id = ${orgId}
    UNION ALL SELECT id, file_name, NULL FROM transfer_imports WHERE organization_id = ${orgId}`);
  const naming = (column: "file_name" | "view") =>
    list((rows as Row[]).filter((row) => names(row[column])).map(({ id }) => String(id)));
  const fileName = sql`CASE WHEN id IN ${naming("file_name")} THEN '—' ELSE file_name END`;
  await tx.execute(sql`
    UPDATE transfer_exports SET
      request = CASE WHEN request ? 'ids'
        THEN jsonb_set(request, '{ids}', ${without(sql`request->'ids'`)}) ELSE request END,
      status = CASE status WHEN 'running' THEN 'failed' ELSE status END,
      code = CASE status WHEN 'running' THEN 'erased' ELSE code END,
      busy_until = NULL,
      file_name = ${fileName},
      scope = CASE WHEN id IN ${naming("view")}
        THEN jsonb_set(scope, '{name}', '"—"') ELSE scope END,
      file = CASE file WHEN 'none' THEN file ELSE 'erased' END
    WHERE organization_id = ${orgId}`);
  const part = (column: SQL) => sql`CASE WHEN ${column} IS NULL THEN NULL
    ELSE jsonb_set(${column}, '{createdIds}', ${without(sql`${column}->'createdIds'`)}) END`;
  await tx.execute(sql`
    UPDATE transfer_imports SET refused = NULL, created_ids = ${without(sql`created_ids`)},
      source = NULL, progress = ${part(sql`progress`)}, previous = ${part(sql`previous`)},
      file_name = ${fileName}
    WHERE organization_id = ${orgId}`);
}
