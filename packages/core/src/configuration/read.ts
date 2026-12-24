import { sql } from "drizzle-orm";
import { decodeValue } from "../records/persistence/codec";
import type { Transaction } from "../tenancy/types";
import { type Items, itemsOf, type RawConfiguration } from "./items";
import { STATE_KINDS, TABLE_KINDS } from "./kinds";
import type { Json, JsonObject } from "./marks";

/** Runs one statement; of the shared database or of a commit of the record store. */
export type Query = (text: string, values?: readonly unknown[]) => Promise<JsonObject[]>;

export const drizzleQuery =
  (tx: Pick<Transaction, "execute">): Query =>
  async (text, values = []) => {
    const parts = text.split(/\$(\d+)/);
    const chunks = parts.map((part, index) =>
      index % 2 === 0 ? sql.raw(part) : sql`${sql.param(values[Number(part) - 1])}`,
    );
    const { rows } = await tx.execute(sql.join(chunks));
    return rows as JsonObject[];
  };

export const identifier = (name: string) => `"${name.replaceAll('"', '""')}"`;

const ENTRY_KINDS = ["made_module", "customization", ...STATE_KINDS.map(({ kind }) => kind)];

/**
 * All of it in one statement, so that no change of somebody else falls between two parts. The
 * transaction has to be the organization's own.
 */
export async function readRaw(query: Query, orgId: string): Promise<RawConfiguration> {
  const sources = TABLE_KINDS.flatMap((kind) => [
    { table: kind.table, where: kind.where },
    ...(kind.children ?? []).map((child) => ({ table: child.table, where: undefined })),
  ]);
  // Only which templates have files; the files themselves are not carried.
  const statement = [
    ...sources.map(
      ({ table, where }) =>
        `SELECT 'table'::text AS store, '${table}'::text AS kind, NULL::text AS key, to_jsonb(t) AS data,
           0::bigint AS place, 0 AS ordinal
         FROM ${identifier(table)} t WHERE organization_id = $1${where ? ` AND ${where}` : ""}`,
    ),
    `SELECT DISTINCT 'table', 'email_template_files', template_id::text,
       jsonb_build_object('template_id', template_id), 0::bigint, 0
     FROM email_template_files WHERE organization_id = $1 AND template_id IS NOT NULL`,
    `SELECT DISTINCT 'table', 'inventory_template_files', template_id::text,
       jsonb_build_object('template_id', template_id), 0::bigint, 0
     FROM inventory_template_files WHERE organization_id = $1 AND template_id IS NOT NULL`,
    `SELECT 'entry', kind, entry_key, data, created_revision, created_ordinal
     FROM record_store_entries WHERE organization_id = $1 AND kind = ANY ($2::text[])`,
  ].join("\nUNION ALL\n");
  const rows = await query(`SELECT * FROM (${statement}) one ORDER BY place, ordinal, key`, [
    orgId,
    ENTRY_KINDS,
  ]);
  const tables = new Map<string, JsonObject[]>();
  const entries: { kind: string; key: string; data: Json }[] = [];
  for (const { store, kind, key, data } of rows) {
    const name = String(kind);
    if (store === "entry")
      entries.push({ kind: name, key: String(key), data: decodeValue(data) as Json });
    else tables.set(name, [...(tables.get(name) ?? []), data as JsonObject]);
  }
  return { tables, entries };
}

export const readItems = async (query: Query, orgId: string): Promise<Items> =>
  itemsOf(await readRaw(query, orgId));
