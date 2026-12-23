import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { StringDecoder } from "node:string_decoder";
import { createGunzip, createGzip } from "node:zlib";
import pg from "pg";
import {
  InstallationError,
  type Manifest,
  type RootName,
  type SequenceEntry,
  sha256OfFile,
  type TableEntry,
} from "./format";

/**
 * The database part of a backup. The embedded PostgreSQL has no pg_dump and a server's own may be
 * missing or older, so the tables are read and written over the normal connection: every value in
 * PostgreSQL's own text form, as pg_dump does. The shape of the database is not copied. The
 * migrations of the application build it again, and the catalog lines prove that it is the same.
 */

const DIGEST_SIZE = 1n << 256n;
const FETCH_ROWS = 500;
const BATCH_CHARACTERS = 4_000_000;
/** Everything the application made; its own temporary schemas and the system's are left out. */
const OWN_SCHEMA = `n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'`;
/** The administrator has another name on every server; the three runtime roles do not. */
const OWNER = (oid: string) =>
  `CASE WHEN pg_get_userbyid(${oid}) IN ('crm_owner', 'crm_app', 'crm_auth')
    THEN pg_get_userbyid(${oid})::text ELSE 'administrator' END`;

const id = (name: string) => pg.escapeIdentifier(name);
const tableName = (table: { schema: string; name: string }) =>
  `${id(table.schema)}.${id(table.name)}`;

export async function connect(url: string): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: url, application_name: "crm-installation" });
  // A server that stops ends the running query; without a listener it would end the process.
  client.on("error", () => undefined);
  await client.connect();
  // One text form on both sides, no limits meant for requests, and an error instead of missing
  // rows should a policy apply to this connection.
  await client.query(`SET TIME ZONE 'UTC'; SET datestyle = 'ISO, YMD'; SET intervalstyle = 'postgres';
    SET bytea_output = 'hex'; SET extra_float_digits = 1; SET synchronize_seqscans = off;
    SET statement_timeout = 0; SET idle_in_transaction_session_timeout = 0; SET row_security = off`);
  return client;
}

export async function beginSnapshot(client: pg.Client): Promise<string> {
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  // The snapshot is taken by the first query, not by BEGIN.
  const { rows } = await client.query("SELECT now()::text AS at, pg_current_snapshot()::text");
  return new Date(rows[0].at).toISOString();
}

type Table = Pick<TableEntry, "schema" | "name" | "columns">;

export async function listTables(client: pg.Client): Promise<Table[]> {
  const { rows } = await client.query(`
    SELECT n.nspname AS schema, c.relname AS name,
      coalesce(json_agg(json_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod))
        ORDER BY a.attnum) FILTER (WHERE a.attgenerated = ''), '[]') AS columns
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    WHERE c.relkind = 'r' AND ${OWN_SCHEMA}
    GROUP BY 1, 2 ORDER BY 1, 2`);
  return rows;
}

/** What this kind of backup would lose. The application uses none of it today. */
async function refuseUnsupported(client: pg.Client): Promise<void> {
  const { rows } = await client.query(`
    SELECT 'table ' || c.oid::regclass AS what FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('p', 'f', 'm') AND ${OWN_SCHEMA}
    UNION ALL SELECT 'large objects' WHERE EXISTS (SELECT FROM pg_largeobject_metadata)`);
  if (rows.length)
    throw new InstallationError(
      `This backup cannot hold: ${rows.map(({ what }) => what).join(", ")}. Extend scripts/installation/database.ts first.`,
    );
}

/** Rows of one table as JSON lines, with their count and digest. */
class RowReader {
  rows = 0;
  private sum = 0n;
  constructor(
    private readonly client: pg.Client,
    private readonly table: Table,
  ) {}

  add(line: string): void {
    this.rows++;
    this.sum += BigInt(`0x${createHash("sha256").update(line).digest("hex")}`);
  }
  get digest(): string {
    return (this.sum % DIGEST_SIZE).toString(16).padStart(64, "0");
  }

  async *read(): AsyncGenerator<string> {
    const columns = this.table.columns.map(({ name }) => `${id(name)}::text`).join(", ");
    await this.client.query(
      `DECLARE backup_rows NO SCROLL CURSOR FOR SELECT ${columns} FROM ONLY ${tableName(this.table)}`,
    );
    for (;;) {
      const { rows } = await this.client.query<(string | null)[]>({
        text: `FETCH ${FETCH_ROWS} FROM backup_rows`,
        rowMode: "array",
      });
      if (!rows.length) break;
      let chunk = "";
      for (const row of rows) {
        const line = JSON.stringify(row);
        this.add(line);
        chunk += `${line}\n`;
      }
      yield chunk;
    }
    await this.client.query("CLOSE backup_rows");
  }
}

/** Writes every table of the running transaction into `folder/database`. */
export async function writeTables(client: pg.Client, folder: string): Promise<TableEntry[]> {
  await refuseUnsupported(client);
  await mkdir(path.join(folder, "database"), { mode: 0o700 });
  const entries: TableEntry[] = [];
  for (const table of await listTables(client)) {
    const file = `database/${table.schema}.${table.name}.jsonl.gz`;
    const reader = new RowReader(client, table);
    await pipeline(
      Readable.from(reader.read()),
      createGzip(),
      createWriteStream(path.join(folder, file), { flags: "wx", mode: 0o600, flush: true }),
    );
    entries.push({
      ...table,
      rows: reader.rows,
      digest: reader.digest,
      file: { path: file, ...(await sha256OfFile(path.join(folder, file))) },
    });
  }
  return entries;
}

async function* linesOf(file: string): AsyncGenerator<string> {
  const decoder = new StringDecoder("utf8");
  let rest = "";
  const source = createReadStream(file);
  const lines = source.pipe(createGunzip());
  source.on("error", (error) => lines.destroy(error));
  for await (const chunk of lines) {
    // Not readline: it also ends a line at U+2028, which JSON leaves as it is.
    const parts = (rest + decoder.write(chunk as Buffer)).split("\n");
    rest = parts.pop() ?? "";
    yield* parts;
  }
  if (rest) throw new InstallationError(`${path.basename(file)} ends in the middle of a row`);
}

/**
 * Fills a freshly migrated database. Foreign keys are taken away and added again after the last
 * row, so the order of tables does not matter and PostgreSQL checks every reference once more.
 * Triggers stay silent: what they wrote is in the backup. All of it is one transaction.
 */
export async function loadTables(
  client: pg.Client,
  folder: string,
  manifest: Manifest,
): Promise<void> {
  await client.query("BEGIN");
  const present = new Map((await listTables(client)).map((table) => [tableName(table), table]));
  const { rows: keys } = await client.query<{ on: string; name: string; definition: string }>(`
    SELECT c.conrelid::regclass::text AS "on", c.conname AS name, pg_get_constraintdef(c.oid) AS definition
    FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE c.contype = 'f' AND ${OWN_SCHEMA} ORDER BY 1, 2`);
  for (const key of keys)
    await client.query(`ALTER TABLE ${key.on} DROP CONSTRAINT ${id(key.name)}`);
  if (present.size) await client.query(`TRUNCATE ${[...present.keys()].join(", ")}`);
  for (const table of manifest.tables) {
    const name = tableName(table);
    if (!present.has(name))
      throw new InstallationError(`The migrations did not create the table ${name}`);
    await client.query(`ALTER TABLE ${name} DISABLE TRIGGER USER`);
    const names = table.columns.map((_, index) => `c${index}`);
    const insert = `INSERT INTO ${name} (${table.columns.map((column) => id(column.name)).join(", ")})
      OVERRIDING SYSTEM VALUE
      SELECT ${table.columns.map(({ type }, index) => `c${index}::${type}`).join(", ")}
      FROM unnest(${names.map((_, index) => `$${index + 1}::text[]`).join(", ")}) AS r(${names.join(", ")})`;
    let batch: (string | null)[][] = names.map(() => []);
    let characters = 0;
    const flush = async () => {
      if (batch[0]?.length) await client.query(insert, batch);
      batch = names.map(() => []);
      characters = 0;
    };
    for await (const line of linesOf(path.join(folder, table.file.path))) {
      for (const [index, value] of (JSON.parse(line) as (string | null)[]).entries())
        batch[index]?.push(value);
      characters += line.length;
      if (characters >= BATCH_CHARACTERS || (batch[0]?.length ?? 0) >= 5_000) await flush();
    }
    await flush();
    await client.query(`ALTER TABLE ${name} ENABLE TRIGGER USER`);
  }
  for (const key of keys)
    await client.query(`ALTER TABLE ${key.on} ADD CONSTRAINT ${id(key.name)} ${key.definition}`);
  for (const sequence of manifest.sequences)
    await client.query("SELECT setval($1::regclass, $2::bigint, $3)", [
      tableName(sequence),
      sequence.value,
      sequence.called,
    ]);
  await client.query("COMMIT");
  await client.query("ANALYZE");
}

export async function readSequences(client: pg.Client): Promise<SequenceEntry[]> {
  const { rows } = await client.query<{ schema: string; name: string }>(`
    SELECT n.nspname AS schema, c.relname AS name FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind = 'S' AND ${OWN_SCHEMA} ORDER BY 1, 2`);
  const entries: SequenceEntry[] = [];
  for (const sequence of rows) {
    const { rows: state } = await client.query(
      `SELECT last_value::text AS value, is_called AS called FROM ${tableName(sequence)}`,
    );
    entries.push({ ...sequence, ...state[0] });
  }
  return entries;
}

export async function readMigrations(client: pg.Client): Promise<Manifest["migrations"]> {
  const { rows } = await client.query("SELECT to_regclass('public.crm_migrations') AS found");
  if (!rows[0].found)
    throw new InstallationError("This database does not belong to the application.");
  return (await client.query("SELECT name, hash FROM public.crm_migrations ORDER BY name")).rows;
}

export async function readServer(client: pg.Client): Promise<Manifest["postgres"]> {
  const { rows } = await client.query(`
    SELECT current_setting('server_version_num')::int / 10000 AS version,
      pg_encoding_to_char(encoding) AS encoding, datcollate AS collate, datctype AS ctype,
      datlocale AS locale,
      CASE datlocprovider WHEN 'i' THEN 'icu' WHEN 'b' THEN 'builtin' ELSE 'libc' END AS "localeProvider"
    FROM pg_database WHERE datname = current_database()`);
  return rows[0];
}

const rights = (what: string, acl: string, type: string, owner: string, from: string) => `
  SELECT format('right %s %s to %s%s', ${what}, a.privilege_type,
    CASE WHEN a.grantee = 0 THEN 'everybody' ELSE pg_get_userbyid(a.grantee)::text END,
    CASE WHEN a.is_grantable THEN ' with grant option' ELSE '' END)
  FROM ${from}, aclexplode(coalesce(${acl}, acldefault('${type}', ${owner}))) a
  WHERE a.grantee <> ${owner}`;

/** Tables, rules, row level security, rights, owners and roles as sorted lines. */
export async function readCatalog(client: pg.Client): Promise<string[]> {
  const relations = "pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace";
  const functions = "pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace";
  const { rows } = await client.query<{ line: string }>(`
    SELECT line FROM (
      SELECT format('%s %s owner %s, row security %s, forced %s', CASE c.relkind WHEN 'r' THEN 'table'
        WHEN 'S' THEN 'sequence' ELSE 'view' END, c.oid::regclass, ${OWNER("c.relowner")},
        c.relrowsecurity, c.relforcerowsecurity)
      FROM ${relations} WHERE c.relkind IN ('r', 'S', 'v') AND ${OWN_SCHEMA}
      UNION ALL
      SELECT format('column %s.%s %s%s%s%s', c.oid::regclass, a.attname, format_type(a.atttypid, a.atttypmod),
        CASE WHEN a.attnotnull THEN ' not null' ELSE '' END,
        ' default ' || pg_get_expr(d.adbin, d.adrelid),
        ' generated ' || nullif(a.attgenerated::text || a.attidentity::text, ''))
      FROM ${relations} JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
      WHERE c.relkind IN ('r', 'v') AND ${OWN_SCHEMA}
      UNION ALL
      SELECT format('constraint %s %s %s', c.conrelid::regclass, c.conname, pg_get_constraintdef(c.oid))
      FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE ${OWN_SCHEMA}
      UNION ALL
      SELECT 'index ' || pg_get_indexdef(c.oid) FROM ${relations} WHERE c.relkind = 'i' AND ${OWN_SCHEMA}
      UNION ALL
      SELECT 'view ' || c.oid::regclass || ' ' || pg_get_viewdef(c.oid) FROM ${relations}
      WHERE c.relkind = 'v' AND ${OWN_SCHEMA}
      UNION ALL
      SELECT format('policy %s %s %s %s to %s using %s check %s', c.oid::regclass, p.polname, p.polcmd,
        p.polpermissive, (SELECT string_agg(CASE WHEN r = 0 THEN 'everybody' ELSE pg_get_userbyid(r)::text END, ','
          ORDER BY pg_get_userbyid(r)) FROM unnest(p.polroles) r),
        pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid))
      FROM pg_policy p JOIN ${relations} ON c.oid = p.polrelid WHERE ${OWN_SCHEMA}
      UNION ALL
      SELECT format('trigger %s %s', t.tgenabled, pg_get_triggerdef(t.oid))
      FROM pg_trigger t JOIN ${relations} ON c.oid = t.tgrelid WHERE NOT t.tgisinternal AND ${OWN_SCHEMA}
      UNION ALL
      SELECT format('function owner %s %s', ${OWNER("p.proowner")}, pg_get_functiondef(p.oid))
      FROM ${functions} WHERE p.prokind IN ('f', 'p') AND ${OWN_SCHEMA}
      UNION ALL SELECT 'extension ' || extname FROM pg_extension
      UNION ALL
      SELECT format('role %s super %s, inherit %s, create role %s, create database %s, bypass row security %s',
        rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolbypassrls)
      FROM pg_roles WHERE rolname IN ('crm_owner', 'crm_app', 'crm_auth')
      UNION ALL ${rights("c.oid::regclass", "c.relacl", "r", "c.relowner", `${relations}`)}
        AND c.relkind IN ('r', 'v') AND ${OWN_SCHEMA}
      UNION ALL ${rights("c.oid::regclass", "c.relacl", "s", "c.relowner", `${relations}`)}
        AND c.relkind = 'S' AND ${OWN_SCHEMA}
      UNION ALL
      SELECT format('right %s.%s %s to %s', c.oid::regclass, t.attname, a.privilege_type,
        CASE WHEN a.grantee = 0 THEN 'everybody' ELSE pg_get_userbyid(a.grantee)::text END)
      FROM ${relations} JOIN pg_attribute t ON t.attrelid = c.oid AND t.attacl IS NOT NULL,
        aclexplode(t.attacl) a WHERE ${OWN_SCHEMA}
      UNION ALL ${rights("p.oid::regprocedure", "p.proacl", "f", "p.proowner", functions)} AND ${OWN_SCHEMA}
      UNION ALL ${rights("n.nspname", "n.nspacl", "n", "n.nspowner", "pg_namespace n")} AND ${OWN_SCHEMA}
      UNION ALL ${rights("'database'", "d.datacl", "d", "d.datdba", "pg_database d")}
        AND d.datname = current_database()
    ) AS lines(line)`);
  return rows.map(({ line }) => line).sort();
}

/** Compares a restored database with the backup; every difference as one line. */
export async function compareDatabase(client: pg.Client, manifest: Manifest): Promise<string[]> {
  const problems: string[] = [];
  await beginSnapshot(client);
  const present = new Set((await listTables(client)).map(tableName));
  for (const table of manifest.tables) {
    const name = `${table.schema}.${table.name}`;
    if (!present.delete(tableName(table))) {
      problems.push(`table ${name} is missing`);
      continue;
    }
    const reader = new RowReader(client, table);
    for await (const _ of reader.read());
    if (reader.rows !== table.rows)
      problems.push(`table ${name} has ${reader.rows} rows instead of ${table.rows}`);
    else if (reader.digest !== table.digest) problems.push(`table ${name} has other content`);
  }
  for (const name of present) problems.push(`table ${name} is not in the backup`);
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if (!same(await readMigrations(client), manifest.migrations))
    problems.push("the migration level differs");
  if (!same(await readSequences(client), manifest.sequences)) problems.push("a sequence differs");
  const catalog = await readCatalog(client);
  const [now, before] = [new Set(catalog), new Set(manifest.catalog)];
  for (const line of manifest.catalog) if (!now.has(line)) problems.push(`lost: ${line}`);
  for (const line of catalog) if (!before.has(line)) problems.push(`added: ${line}`);
  await client.query("COMMIT");
  return problems;
}

/** Files that the rows of the running transaction name, with the checksum they were stored with. */
export async function referencedFiles(
  client: pg.Client,
): Promise<{ root: RootName; path: string; sha256: string | null }[]> {
  const { rows } = await client.query(`
    SELECT 'attachments' AS root, organization_id || '/' || id AS path, sha256
    FROM content_blobs WHERE state = 'ready'
    UNION
    SELECT 'attachments', organization_id || '/' || (f ->> '$storage_key'), f ->> '$checksum'
    FROM record_store_entries, jsonb_path_query(data, '$.**.fields ? (exists (@."$storage_key"))') f
    WHERE data::text LIKE '%$storage_key%' AND f ->> '$state' = 'ready' AND f ->> '$type' = 'file'
    UNION
    SELECT 'backups', organization_id || '/' || id || '/' || (p ->> 'file'), NULL
    FROM data_backups, jsonb_array_elements(parts) p WHERE status = 'ready'
    UNION
    SELECT 'exports', organization_id || '/' || id || '.csv.gz', NULL
    FROM transfer_exports WHERE file = 'stored'
    ORDER BY 1, 2`);
  return rows;
}
