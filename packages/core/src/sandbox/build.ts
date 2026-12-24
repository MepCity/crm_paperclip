import { randomBytes } from "node:crypto";
import { schema } from "@crm/db";
import { eq, sql } from "drizzle-orm";
import { pgCode } from "../approvals/shared";
import { applyTables } from "../configuration/apply-tables";
import { SANDBOX_ID_OFFSET } from "../configuration/diff";
import {
  fingerprint,
  type Items,
  itemId,
  itemsOf,
  pageOf,
  teamModulesOf,
} from "../configuration/items";
import {
  ENVIRONMENT_ENTRIES,
  ENVIRONMENT_TABLES,
  type ItemPage,
  REQUIRED_PAGES,
  STATE_KINDS,
} from "../configuration/kinds";
import { type Json, type JsonObject, marked } from "../configuration/marks";
import { drizzleQuery, identifier, type Query, readRaw } from "../configuration/read";
import { ensureReadyTemplates } from "../inventory-templates/ready-made";
import type { FieldDefinition, RecordData } from "../records/contract";
import { bundleOf, moduleNamesOf } from "../records/fixture/made/store";
import { createSeedState } from "../records/fixture/seed-state";
import { type MadeModule, madeModuleName, madeModuleNumber } from "../records/made-modules";
import { decodeValue, encodeValue } from "../records/persistence/codec";
import type { Transaction } from "../tenancy/types";
import { ensureDefaultGroup } from "../variables/service";
import { chooseRecords, NOT_COPIED_MODULES, type RecordSource, withParents } from "./data";
import { SANDBOX_LIMITS, type SandboxKind } from "./model";

export interface CopyPlan {
  parentId: string;
  /** Names the copy in the address, and in the strip across its pages. */
  slug: string;
  name: string;
  actorId: string;
  kind: SandboxKind;
  pages: readonly ItemPage[] | null;
  modules: readonly string[];
  recordLimit: number;
  /** Which of the two sandboxes it is; their made modules get numbers of their own. */
  slot: number;
  fieldsOf: (module: string) => readonly FieldDefinition[];
  now: Date;
}
export interface MadeCopy {
  orgId: string;
  salt: string;
  baseline: { kind: string; key: string; fingerprint: string }[];
}

const enter = (tx: Transaction, orgId: string) =>
  tx.execute(sql`SELECT set_config('app.org_id', ${orgId}, true)`);

export const pagesOf = (pages: readonly ItemPage[] | null): ReadonlySet<ItemPage> | null =>
  pages && new Set([...REQUIRED_PAGES, ...pages]);

interface Entry {
  kind: string;
  module: string;
  key: string;
  value: unknown;
}

async function insertEntries(query: Query, orgId: string, entries: readonly Entry[]) {
  await query("INSERT INTO record_store_heads (organization_id, revision) VALUES ($1::uuid, 1)", [
    orgId,
  ]);
  const size = 1000;
  for (let start = 0; start < entries.length; start += size) {
    const rows = entries.slice(start, start + size);
    await query(
      `INSERT INTO record_store_entries
         (organization_id, kind, module, entry_key, data, created_revision, created_ordinal)
       SELECT $1::uuid, e.kind, e.module, e.entry_key, e.data::jsonb, 1, $6::int + e.ordinal
       FROM unnest($2::text[], $3::text[], $4::text[], $5::text[])
         WITH ORDINALITY AS e(kind, module, entry_key, data, ordinal)`,
      [
        orgId,
        rows.map(({ kind }) => kind),
        rows.map(({ module }) => module),
        rows.map(({ key }) => key),
        rows.map(({ value }) => encodeValue(value)),
        start,
      ],
    );
  }
}

const storedRecords = (rows: readonly JsonObject[]) =>
  rows.map(({ data }) => decodeValue(data) as RecordData);

const productionRecords = (query: Query, parentId: string): RecordSource => ({
  newest: async (module, limit) =>
    storedRecords(
      await query(
        `SELECT data FROM record_store_entries
         WHERE organization_id = $1 AND kind = 'record' AND module = $2
         ORDER BY data -> 'fields' ->> 'Created_Time' DESC NULLS LAST,
           created_revision DESC, created_ordinal DESC LIMIT $3`,
        [parentId, module, limit],
      ),
    ),
  byIds: async (module, ids) =>
    storedRecords(
      await query(
        `SELECT data FROM record_store_entries
         WHERE organization_id = $1 AND kind = 'record' AND module = $2
           AND entry_key = ANY ($3::text[])`,
        [parentId, module, ids],
      ),
    ),
});

function sampleRecords(userId: string, now: Date): RecordSource {
  const { modules } = createSeedState(userId, now);
  const rows = (module: string) => [...(modules.get(module)?.records.values() ?? [])];
  return {
    newest: async (module, limit) => rows(module).slice(0, limit),
    byIds: async (module, ids) => rows(module).filter(({ id }) => ids.includes(id)),
  };
}

/** Runs over all records were production's; a copy starts without one. */
const settled = (kind: string, value: unknown): unknown =>
  ["scoring_rule", "segmentation", "abm"].includes(kind)
    ? { ...(value as object), run: null }
    : value;

/** Numbers of modules made in this sandbox begin behind a gap, away from those of production. */
function reservedModule(entries: readonly Entry[], plan: CopyPlan): Entry {
  const last = Math.max(0, ...entries.map(({ key }) => madeModuleNumber(key)));
  const number = Math.min(9_000, last) + 100 * plan.slot;
  const stamp = plan.now.toISOString();
  const value: MadeModule = {
    number,
    hidden: true,
    position: 0,
    createdBy: plan.actorId,
    createdTime: stamp,
    deletedTime: stamp,
  };
  return { kind: "made_module", module: "", key: madeModuleName(number), value };
}

async function recordEntries(
  query: Query,
  plan: CopyPlan,
  entries: readonly Entry[],
): Promise<Entry[]> {
  const made = new Map(
    entries.filter(({ kind }) => kind === "made_module").map(({ key, value }) => [key, value]),
  ) as ReadonlyMap<string, MadeModule>;
  const names = moduleNamesOf(made);
  const rows =
    plan.kind === "configuration"
      ? new Map<string, RecordData[]>()
      : plan.kind === "sample"
        ? await chooseRecords(
            names.filter((name) => !bundleOf(name)?.childModule && !NOT_COPIED_MODULES.has(name)),
            SANDBOX_LIMITS.samplePerModule,
            sampleRecords(plan.actorId, plan.now),
            plan.fieldsOf,
          )
        : await chooseRecords(
            withParents(plan.modules, plan.fieldsOf).filter((name) => names.includes(name)),
            plan.recordLimit,
            productionRecords(query, plan.parentId),
            plan.fieldsOf,
          );
  const counters = new Map(
    (
      await query(
        `SELECT module, data FROM record_store_entries
         WHERE organization_id = $1 AND kind = 'counters'`,
        [plan.parentId],
      )
    ).map(({ module, data }) => [String(module), decodeValue(data) as Record<string, unknown>]),
  );
  return names.flatMap((module) => {
    // Files wait for their removal in production only.
    const { attachmentCleanupIntents: _files, ...state } = counters.get(module) ?? {};
    const nextId = (bundleOf(module)?.initialNextId ?? 1n) + SANDBOX_ID_OFFSET;
    return [
      { kind: "counters", module, key: "state", value: { ...state, nextId } },
      ...(rows.get(module) ?? [])
        .toReversed()
        .map((record) => ({ kind: "record", module, key: record.id, value: record })),
    ];
  });
}

/** Whether an item belongs to the copy that was asked for. */
export function copied(items: Items, plan: Pick<CopyPlan, "pages" | "kind" | "modules">): Items {
  const pages = pagesOf(plan.pages);
  // As in the reference: rules about products mean nothing without the products.
  const withProducts = plan.kind === "partial" && plan.modules.includes("Products");
  return new Map(
    [...items].filter(
      ([, item]) =>
        !item.personal &&
        (!pages || pages.has(pageOf(item))) &&
        (item.kind !== "cpq_rule" || withProducts),
    ),
  );
}

/**
 * Makes the organization that holds a copy, inside the caller's transaction. The parent's row is
 * locked by the caller, so that two copies never count each other wrong.
 */
export async function makeCopy(tx: Transaction, plan: CopyPlan): Promise<MadeCopy> {
  const { parentId, actorId, now } = plan;
  const query = drizzleQuery(tx);
  await enter(tx, parentId);
  // Its first use makes it. Made on both sides later, it would be two different groups.
  await ensureDefaultGroup(tx, parentId);
  await ensureReadyTemplates(tx, parentId);
  const raw = await readRaw(query, parentId);
  const salt = randomBytes(24).toString("base64url");
  const items = copied(itemsOf(raw), plan);

  const environment = new Map<string, JsonObject[]>();
  for (const table of [...ENVIRONMENT_TABLES, "member_access"])
    environment.set(
      table,
      (
        await query(
          `SELECT to_jsonb(t) AS data FROM ${identifier(table)} t WHERE organization_id = $1`,
          [parentId],
        )
      ).map(({ data }) => data as JsonObject),
    );
  const kinds = [
    ...ENVIRONMENT_ENTRIES,
    "made_module",
    "customization",
    ...STATE_KINDS.map(({ kind }) => kind),
  ];
  const stateKinds = new Set(STATE_KINDS.map(({ kind }) => kind));
  const teams = new Set(teamModulesOf(raw.entries));
  const all: Entry[] = (
    await query(
      `SELECT kind, module, entry_key AS key, data FROM record_store_entries
       WHERE organization_id = $1 AND kind = ANY ($2::text[])
       ORDER BY created_revision, created_ordinal`,
      [parentId, kinds],
    )
  ).map(({ kind, module, key, data }) => ({
    kind: String(kind),
    module: String(module),
    key: String(key),
    value: marked(settled(String(kind), decodeValue(data)) as Json, salt),
  }));
  // Team modules stay in production, and so does what is stored for them (ADR 0046).
  const stored = all
    .filter(({ module, key }) => !teams.has(module) && !teams.has(key))
    .filter(
      (entry) =>
        !stateKinds.has(entry.kind) ||
        items.has(itemId(entry)) ||
        // The definitions of the modules always come along, and their fields cannot do without.
        entry.kind === "global_set" ||
        // A ready-made process somebody removed stays removed.
        (entry.kind === "blueprint" && (entry.value as JsonObject).removed === true),
    );
  const records = await recordEntries(query, plan, stored);
  const reserved = reservedModule(all, plan);

  const { organizations, memberships } = schema;
  const [parent] = await tx.select().from(organizations).where(eq(organizations.id, parentId));
  if (!parent) throw new Error("The organization of a sandbox is missing.");
  const { id: _id, createdAt: _c, updatedAt: _u, ...settings } = parent;
  const [copy] = await tx
    .insert(organizations)
    .values({
      ...settings,
      name: plan.name,
      slug: plan.slug,
      sandboxOf: parentId,
      // Production's policies hold at the door; the copy has none of its own.
      securityRules: false,
    })
    .returning({ id: organizations.id });
  if (!copy) throw new Error("Organization insert returned no row");
  const members = await tx
    .select()
    .from(memberships)
    .where(eq(memberships.organizationId, parentId));
  if (members.length)
    await tx
      .insert(memberships)
      .values(members.map((member) => ({ ...member, organizationId: copy.id })));

  await enter(tx, copy.id);
  await applyTables(query, {
    orgId: copy.id,
    actorId,
    now,
    put: [...items.values()].map((item) => ({ ...item, value: marked(item.value, salt) })),
    remove: [],
    current: new Map(),
    salt,
    keepSwitches: true,
  });
  for (const [table, rows] of environment)
    if (rows.length)
      await query(
        `INSERT INTO ${identifier(table)}
         SELECT * FROM jsonb_populate_recordset(NULL::${identifier(table)}, $1::jsonb)`,
        [JSON.stringify(rows.map((row) => ({ ...row, organization_id: copy.id })))],
      );
  await query("INSERT INTO access_versions (organization_id, version) VALUES ($1::uuid, 1)", [
    copy.id,
  ]);
  await insertEntries(query, copy.id, [...stored, reserved, ...records]);
  await enter(tx, parentId);
  return {
    orgId: copy.id,
    salt,
    baseline: [...items.values()].map((item) => ({
      kind: item.kind,
      key: item.key,
      fingerprint: fingerprint(item, salt),
    })),
  };
}

/**
 * Deletes a copy for good, inside the caller's transaction. Every statement names the production
 * organization too, so this can never touch an organization that is no sandbox of it.
 */
export async function destroyCopy(tx: Transaction, parentId: string, copyId: string) {
  const query = drizzleQuery(tx);
  const [found] = await query(
    "SELECT 1 AS found FROM organizations WHERE id = $1::uuid AND sandbox_of = $2::uuid FOR UPDATE",
    [copyId, parentId],
  );
  if (!found) return;
  await enter(tx, copyId);
  const tables = (
    await query(
      `SELECT c.relname AS name FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'organization_id'
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT a.attisdropped`,
    )
  ).map(({ name }) => String(name));
  // Tables name each other in an order nobody has to write down: what is still named waits.
  for (let left = tables; left.length; ) {
    const later: string[] = [];
    for (const table of left) {
      await query("SAVEPOINT destroy_copy");
      try {
        await query(
          `DELETE FROM ${identifier(table)} WHERE organization_id =
             (SELECT id FROM organizations WHERE id = $1::uuid AND sandbox_of = $2::uuid)`,
          [copyId, parentId],
        );
      } catch (error) {
        await query("ROLLBACK TO SAVEPOINT destroy_copy");
        if (!["23503", "23001"].includes(pgCode(error) ?? "")) throw error;
        later.push(table);
      }
      await query("RELEASE SAVEPOINT destroy_copy");
    }
    if (later.length === left.length) throw new Error("A sandbox could not be deleted.");
    left = later;
  }
  await query("DELETE FROM organizations WHERE id = $1::uuid AND sandbox_of = $2::uuid", [
    copyId,
    parentId,
  ]);
  await enter(tx, parentId);
}
