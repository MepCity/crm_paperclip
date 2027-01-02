import { sql } from "drizzle-orm";
import { withOrg } from "../../tenancy";
import type { OrgContext } from "../../tenancy/types";
import { turnTaker } from "../../turns";
import type { RecordWriteObserver } from "../write-observer";
import { openRecordStore, readyStore } from "./open-store";
import { fixtureModules } from "./registry";
import { settleReplacedDemand } from "./sales-orders/stock";
import type { FixtureStore } from "./store";

/**
 * The synthetic records an organization gets when it is first opened, and their removal.
 *
 * What counts as one is read from the database and never guessed from its content. All of this has
 * to hold (ADR 0033):
 * - it was stored by the first commit, which holds the seed and nothing a person entered;
 * - it has one of the ids the seed gives out, all of them below those of real records;
 * - its row was never written again. Every change moves `updated_at`, also one that was taken back;
 *   a record that was deleted and restored is a new row;
 * - nothing that stays needs it: no other record, file, note, tag, link, process, post or draft.
 */
export interface SampleModule {
  module: string;
  ids: string[];
}
export interface SampleData {
  /** In the order of the modules; none means there is nothing to remove. */
  modules: SampleModule[];
  count: number;
  /** Records of the seed that stay: changed since, deleted by hand, or used by something. */
  kept: number;
}

/** Rows a module writes by itself for its parent; they neither protect it nor outlive it. */
const DERIVED: Readonly<Record<string, string>> = { DealHistory: "Potential_Name" };

/** What people or processes attached to a record outside the record store. */
const USES = [
  "approval_requests",
  "feed_posts",
  "feed_comments",
  "webform_submissions",
  "cadence_enrollments",
  "journey_instances",
  "record_attributions",
  "portal_identities",
  "mail_drafts",
  "wizard_drafts",
  "wizard_submissions",
];

const seedIds = new Map<string, ReadonlySet<string>>();
function seedIdsOf(module: string): ReadonlySet<string> {
  let ids = seedIds.get(module);
  if (!ids) {
    const bundle = fixtureModules[module];
    ids = new Set(
      (bundle?.generateSeed(new Date(0)) ?? [])
        .map(({ id }) => id)
        .filter((id) => bundle && /^\d+$/.test(id) && BigInt(id) < bundle.initialNextId),
    );
    seedIds.set(module, ids);
  }
  return ids;
}

/** Every text inside a value: a reference is found whatever shape it is stored in. */
function visitTexts(value: unknown, visit: (text: string) => void): void {
  if (typeof value === "string") visit(value);
  else if (value instanceof Map || value instanceof Set) visitTexts([...value], visit);
  else if (Array.isArray(value)) for (const item of value) visitTexts(item, visit);
  else if (value && typeof value === "object")
    for (const item of Object.values(value)) visitTexts(item, visit);
}

async function find(ctx: OrgContext, store: FixtureStore): Promise<SampleData> {
  const { stored, used } = await withOrg(ctx, async (tx) => {
    const rows = await tx.execute(sql`
      SELECT e.module, e.entry_key AS id FROM record_store_entries e
      JOIN record_store_heads h ON h.organization_id = e.organization_id
      WHERE e.organization_id = ${ctx.orgId} AND e.kind = 'record'
        AND e.created_revision = 1 AND e.updated_at = h.created_at
      ORDER BY e.created_ordinal`);
    const uses = await tx.execute(
      sql.join(
        USES.map(
          (table) => sql`
            SELECT record_id AS id FROM ${sql.identifier(table)}
            WHERE organization_id = ${ctx.orgId} AND record_id IS NOT NULL`,
        ),
        sql` UNION `,
      ),
    );
    return {
      stored: rows.rows as { module: string; id: string }[],
      used: uses.rows.map((row) => String(row.id)),
    };
  });

  /** Id → modules: ids of different modules do not meet, and if they did, both would stay. */
  const free = new Map<string, Set<string>>();
  let seeds = 0;
  for (const module of Object.keys(fixtureModules)) seeds += seedIdsOf(module).size;
  for (const { module, id } of stored)
    if (seedIdsOf(module).has(id) && store.modules.get(module)?.records.has(id))
      free.set(id, (free.get(id) ?? new Set()).add(module));
  if (!free.size) return { modules: [], count: 0, kept: 0 };

  // What stays protects what it names, and that in turn what it names itself.
  const waiting: unknown[] = [];
  const keep = (id: string) => {
    const modules = free.get(id);
    if (!modules) return;
    free.delete(id);
    for (const module of modules)
      waiting.push(store.modules.get(module)?.records.get(id)?.fields ?? null);
  };
  for (const id of used) keep(id);
  for (const [module, { records, deletedRecords, tagLinks }] of store.modules) {
    for (const record of deletedRecords?.values() ?? []) waiting.push(record.fields);
    for (const [id, tags] of tagLinks ?? []) if (tags.size) keep(id);
    if (module in DERIVED) continue;
    for (const [id, record] of records) if (!free.get(id)?.has(module)) waiting.push(record.fields);
  }
  for (const { holder, item } of store.links.values()) {
    keep(holder.id);
    keep(item.id);
  }
  for (const key of store.blueprintRecords.keys()) keep(key.slice(key.indexOf(":") + 1));
  for (const entry of store.events.values()) waiting.push(entry.writes, entry.deletions);
  const turn = turnTaker();
  while (waiting.length) {
    visitTexts(waiting.pop(), keep);
    const wait = turn();
    if (wait) await wait;
  }

  const modules = Object.keys(fixtureModules).flatMap((module) => {
    const ids = [...seedIdsOf(module)].filter((id) => free.get(id)?.has(module));
    return ids.length ? [{ module, ids }] : [];
  });
  const count = modules.reduce((sum, { ids }) => sum + ids.length, 0);
  return { modules, count, kept: seeds - count };
}

async function openStore(ctx: OrgContext): Promise<FixtureStore | undefined> {
  const now = () => new Date();
  await openRecordStore(ctx, now);
  const store = readyStore(ctx, now);
  // Without a database nothing tells a sample record from another one.
  return store?.persistence ? store : undefined;
}

/** The sample records that can go. The caller has checked who asks. */
export async function findSampleData(ctx: OrgContext): Promise<SampleData> {
  const store = await openStore(ctx);
  return store ? find(ctx, store) : { modules: [], count: 0, kept: 0 };
}

/**
 * Removes them for good in one commit. They are looked up again inside the store's own write
 * queue, so a record somebody changes at this moment is either changed before, and stays, or the
 * change finds it gone. Workflow rules do not run: nobody deleted a record of theirs.
 */
export async function removeSampleData(
  ctx: OrgContext,
  observer?: RecordWriteObserver,
): Promise<SampleData> {
  const store = await openStore(ctx);
  const removed = await store?.startUnit(async () => {
    const found = await find(ctx, store);
    if (!found.count) return found;
    const gone = new Map(found.modules.map(({ module, ids }) => [module, new Set(ids)]));
    const modules = new Map(store.modules);
    for (const [module, ids] of gone) {
      const current = modules.get(module);
      if (!current) continue;
      const records = new Map(current.records);
      for (const id of ids) records.delete(id);
      modules.set(module, { ...current, records });
    }
    const deals = gone.get("Deals");
    for (const [module, field] of Object.entries(DERIVED)) {
      const current = modules.get(module);
      if (!current || !deals) continue;
      const records = new Map(current.records);
      for (const [id, { fields }] of records) {
        const parent = fields[field];
        if (parent && typeof parent === "object" && "id" in parent && deals.has(String(parent.id)))
          records.delete(id);
      }
      modules.set(module, { ...current, records });
    }
    settleReplacedDemand(store.modules, modules, (rows) => store.fork(rows));
    store.modules = modules;
    const history = new Map(store.history);
    for (const [key, { stream, subject }] of history)
      if (
        gone.get(stream.module)?.has(stream.recordId) ||
        gone.get(subject.module)?.has(subject.recordId)
      )
        history.delete(key);
    store.history = history;
    if (observer) store.announce(observer, ctx, [], { deleted: found.modules, restored: [] });
    return found;
  });
  return removed ?? { modules: [], count: 0, kept: 0 };
}
