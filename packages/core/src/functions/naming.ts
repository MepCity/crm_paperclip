import { type SQL, sql } from "drizzle-orm";
import { type Row, rowsOf } from "../approvals/shared";
import type { Transaction } from "../tenancy/types";

/** Something that names a variable, query or connection in its text. */
export interface NamedBy {
  kind: "function" | "template";
  id: string;
  name: string;
}

/** Functions whose code has the API name as a text; letters, digits and `_` need no escape. */
export const functionsNaming = (orgId: string, apiName: string): SQL =>
  sql`SELECT 'function' AS kind, id, name FROM functions
    WHERE organization_id = ${orgId} AND code ~* ${`["'\`]${apiName}["'\`]`}`;

export async function namedBy(tx: Transaction, query: SQL): Promise<NamedBy[]> {
  return rowsOf(await tx.execute(query)).map((row: Row) => ({
    kind: row.kind as NamedBy["kind"],
    id: String(row.id),
    name: String(row.name),
  }));
}
