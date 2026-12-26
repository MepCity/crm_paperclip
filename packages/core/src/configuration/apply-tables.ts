import { type Item, type Items, knownSecrets, withholdsValue } from "./items";
import { TABLE_KINDS, type TableKind } from "./kinds";
import { hasMark, type JsonObject, unmarked } from "./marks";
import { identifier, type Query } from "./read";

export interface TableWrite {
  orgId: string;
  /** Who is noted as the person that changed the items. */
  actorId: string;
  now: Date;
  put: readonly Item[];
  remove: readonly Item[];
  /** What the organization has now. */
  current: Items;
  /** What the marks were made with. */
  salt: string;
  /** For a sandbox, where nothing is called: an item keeps its switch although a secret is missing. */
  keepSwitches?: boolean;
}

const TOUCHED_BY = ["updated_by", "modified_by"];
const TOUCHED_AT = ["updated_at", "modified_at"];
const rowOf = (item: Item | undefined) => item?.value.row as JsonObject | undefined;

/** Writes rows as they are. With a key given, those that have the same one are replaced. */
async function write(
  query: Query,
  table: string,
  rows: readonly JsonObject[],
  primaryKey?: readonly string[],
) {
  const [first] = rows;
  if (!first) return;
  const columns = Object.keys(first).map(identifier);
  const key = primaryKey && ["organization_id", ...primaryKey].map(identifier);
  const rest = columns.filter((column) => !key?.includes(column));
  await query(
    `INSERT INTO ${identifier(table)} (${columns.join(", ")})
     SELECT ${columns.join(", ")} FROM jsonb_populate_recordset(NULL::${identifier(table)}, $1::jsonb)
     ${
       key
         ? `ON CONFLICT (${key.join(", ")}) DO UPDATE
            SET ${rest.map((column) => `${column} = excluded.${column}`).join(", ")}`
         : ""
     }`,
    [JSON.stringify(rows)],
  );
}

/** A parent role has to stand before the roles below it. */
function parentsFirst(items: readonly Item[]): Item[] {
  const left = new Map(items.map((item) => [item.key, item]));
  const sorted: Item[] = [];
  const visit = (item: Item) => {
    if (!left.delete(item.key)) return;
    const parent = left.get(String(rowOf(item)?.parent_role_id));
    if (parent) visit(parent);
    sorted.push(item);
  };
  for (const item of items) visit(item);
  return sorted;
}

async function putOne(query: Query, kind: TableKind, item: Item, job: TableWrite) {
  const { orgId, actorId, now, current, salt } = job;
  const own = current.get(`${item.kind}/${item.key}`);
  const old = rowOf(own);
  const secrets = knownSecrets(own, salt);
  const row: JsonObject = { ...unmarked(rowOf(item) ?? {}, secrets) };
  const stamp = now.toISOString();
  row.organization_id = orgId;
  if (withholdsValue(kind.kind, row)) row.value = old?.value ?? null;
  // Without its secret it would call a wrong address.
  if (!job.keepSwitches && hasMark(row))
    for (const switchName of ["active", "enabled"]) if (switchName in row) row[switchName] = false;
  for (const column of TOUCHED_BY) if (column in row) row[column] = actorId;
  for (const column of TOUCHED_AT) if (column in row) row[column] = stamp;
  if (kind.runsAs && row[kind.runsAs] !== null) row[kind.runsAs] = actorId;
  if (kind.kind === "calendar_booking_form") {
    // A copy or deployment requires activation in the receiving organization.
    row.active = false;
    if (!job.keepSwitches) {
      row.created_by = old?.created_by ?? actorId;
      row.created_at = old?.created_at ?? now.toISOString();
    }
  }
  if ("revision" in row) row.revision = Number(old?.revision ?? 0) + 1;
  const versioned = kind.children?.filter((child) => child.version) ?? [];
  const [first] = versioned;
  if (first && Number(row.version) > 0) {
    // The numbers of the receiving organization go on; its older versions stay.
    const [last] = await query(
      `SELECT coalesce(max(version), 0)::int AS version FROM ${identifier(first.table)}
       WHERE organization_id = $1 AND ${identifier(first.parent)}::text = $2`,
      [orgId, item.key],
    );
    row.version = Number(last?.version ?? 0) + 1;
  } else if (!first && old && "version" in row)
    row.version = Math.max(Number(row.version), Number(old.version) + 1);
  await write(query, kind.table, [row], kind.primaryKey);
  const children = item.value.children as Record<string, JsonObject[]> | undefined;
  for (const child of kind.children ?? []) {
    const rows = (children?.[child.table] ?? []).map((one) => ({
      ...unmarked(one, secrets),
      organization_id: orgId,
      ...(child.version ? { version: row.version ?? 1 } : {}),
      ...("saved_by" in one ? { saved_by: actorId, saved_at: stamp } : {}),
      ...("published_by" in one ? { published_by: actorId, published_at: stamp } : {}),
      ...("restored_from" in one ? { restored_from: null } : {}),
    }));
    await write(query, child.table, rows);
  }
}

/** The step a failed statement belonged to, so that the refusal can name the item. */
export class ItemWriteError extends Error {
  override name = "ItemWriteError";
  constructor(
    readonly item: Item,
    readonly removing: boolean,
    cause: unknown,
  ) {
    super("A configuration item was not written", { cause });
  }
}

export async function applyTables(query: Query, job: TableWrite): Promise<void> {
  const { orgId, now, put, remove } = job;
  const attempt = async (item: Item, removing: boolean, work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      throw new ItemWriteError(item, removing, error);
    }
  };
  // Names become free before they are given out again.
  for (const kind of [...TABLE_KINDS].reverse()) {
    const gone = remove.filter((item) => item.kind === kind.kind);
    for (const item of kind.kind === "role" ? parentsFirst(gone).reverse() : gone) {
      const at = kind.primaryKey[0] ?? "id";
      await attempt(item, true, () =>
        kind.softDelete
          ? query(
              `UPDATE ${identifier(kind.table)} SET ${identifier(kind.softDelete)} = $3::timestamptz
               WHERE organization_id = $1 AND ${identifier(at)}::text = $2`,
              [orgId, item.key, now.toISOString()],
            )
          : removeRows(query, kind, orgId, item.key, at),
      );
    }
  }
  for (const kind of TABLE_KINDS) {
    const items = put.filter((item) => item.kind === kind.kind);
    // Out of the way first: a default of one item may move to another of them.
    for (const child of kind.children ?? [])
      if (!child.version && items.length)
        await query(
          `DELETE FROM ${identifier(child.table)}
           WHERE organization_id = $1 AND ${identifier(child.parent)}::text = ANY ($2::text[])`,
          [orgId, items.map(({ key }) => key)],
        );
    for (const item of kind.kind === "role" ? parentsFirst(items) : items)
      await attempt(item, false, () => putOne(query, kind, item, job));
  }
}

async function removeRows(query: Query, kind: TableKind, orgId: string, key: string, at: string) {
  for (const child of [...(kind.children ?? [])].reverse())
    await query(
      `DELETE FROM ${identifier(child.table)}
       WHERE organization_id = $1 AND ${identifier(child.parent)}::text = $2`,
      [orgId, key],
    );
  await query(
    `DELETE FROM ${identifier(kind.table)} WHERE organization_id = $1 AND ${identifier(at)}::text = $2`,
    [orgId, key],
  );
}
