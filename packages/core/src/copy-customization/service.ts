import { createHash, randomBytes } from "node:crypto";
import { getAccessSnapshot } from "../access";
import { applyConfiguration } from "../configuration/apply";
import type { Item } from "../configuration/items";
import type { JsonObject } from "../configuration/marks";
import { drizzleQuery, type Query, readItems } from "../configuration/read";
import { getDb } from "../database";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../errors";
import { ensureReadyTemplates } from "../inventory-templates/ready-made";
import { madeModulesOf } from "../records/fixture/made/store";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import { loadedStore, openRecordStore } from "../records/fixture/open-store";
import type { ModuleNamePair } from "../records/made-modules";
import { assertNotSandbox, organizationOwner, withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import {
  type FinishedTransfer,
  type LeftOut,
  TRANSFER_LIMITS,
  type TransferOverview,
  type TransferResult,
} from "./model";
import { pack, type Receiver, recordIdsIn, unpack, uuidsIn } from "./package";

const hashOf = (key: string) => createHash("sha256").update(key).digest("hex");
const EXPIRES = `now() + interval '${TRANSFER_LIMITS.keyHours} hours'`;

/** Administrators of a production organization only. */
async function assertAdministrator(ctx: OrgContext): Promise<void> {
  if ((await getAccessSnapshot(ctx)).profileKind !== "administrator")
    throw new ForbiddenError(undefined, "permission_denied");
  await assertNotSandbox(ctx.orgId);
}

const inOrg = <T>(ctx: OrgContext, work: (query: Query) => Promise<T>) =>
  withOrg(ctx, (tx) => work(drizzleQuery(tx)));

/** Forgets the packages of keys that are over; also of organizations nobody opens any more. */
export async function forgetExpiredTransfers(): Promise<void> {
  await drizzleQuery(getDb())(
    `UPDATE configuration_transfers SET package = NULL, salt = NULL, status = 'cancelled',
       result = jsonb_build_object('expired', true)
     WHERE status IN ('waiting', 'offered') AND expires_at <= now()`,
  );
}

interface Stored {
  id: string;
  status: "waiting" | "offered";
  expiresAt: string;
  sourceName: string;
  sentAt: string;
  salt: string;
  items: Item[];
  leftOut: LeftOut[];
}
const instant = (value: unknown) => new Date(String(value)).toISOString();

async function open(query: Query, orgId: string): Promise<Stored | null> {
  const [row] = await query(
    `SELECT * FROM configuration_transfers
     WHERE organization_id = $1 AND status IN ('waiting', 'offered') AND expires_at > now()`,
    [orgId],
  );
  if (!row) return null;
  const held = row.package as { items: Item[]; leftOut: LeftOut[] } | null;
  return {
    id: String(row.id),
    status: row.status as Stored["status"],
    expiresAt: instant(row.expires_at),
    sourceName: String(row.source_name ?? ""),
    sentAt: row.sent_at ? instant(row.sent_at) : "",
    salt: String(row.salt ?? ""),
    items: held?.items ?? [],
    leftOut: held?.leftOut ?? [],
  };
}

/** As the record state is at this moment. */
function madeOf(orgId: string): { moduleNumbers: number[]; modules: string[] } {
  const made = loadedStore(orgId)?.made;
  return {
    moduleNumbers: [...(made?.values() ?? [])].map(({ number }) => number),
    modules: madeModulesOf(made).map(([name]) => name),
  };
}

function assertNoModules(modules: readonly string[]) {
  if (modules.length)
    throw new ConflictError(
      errorText(
        "transferModules",
        "Delete the modules you made before you take over another setup.",
      ),
    );
}

async function receiverOf(
  query: Query,
  ctx: OrgContext,
): Promise<Omit<Receiver, "items"> & { modules: string[]; records: number }> {
  const access = await query(
    "SELECT profile_id, role_id FROM member_access WHERE organization_id = $1",
    [ctx.orgId],
  );
  const [counted] = await query(
    `SELECT count(*)::int AS records FROM record_store_entries
     WHERE organization_id = $1 AND kind = 'record'`,
    [ctx.orgId],
  );
  return {
    ...madeOf(ctx.orgId),
    ownerId: (await organizationOwner(ctx.orgId)) ?? ctx.userId,
    profiles: new Set(access.map((row) => String(row.profile_id))),
    roles: new Set(access.map((row) => String(row.role_id))),
    records: Number(counted?.records ?? 0),
  };
}

async function receiptsOf(query: Query, orgId: string): Promise<number> {
  const [row] = await query(
    `SELECT count(*)::int AS receipts FROM configuration_transfers
     WHERE organization_id = $1 AND status = 'done'`,
    [orgId],
  );
  return Number(row?.receipts ?? 0);
}

const HISTORY_SHOWN = 100;
/** Both directions; of a transfer somebody else received only what the sender did itself. */
async function historyOf(orgId: string): Promise<FinishedTransfer[]> {
  const rows = await drizzleQuery(getDb())(
    `SELECT t.id, t.organization_id = $1::uuid AS received, t.status, t.result, t.source_name,
       o.name AS receiver, t.sent_at, t.expires_at,
       coalesce(t.finished_at, t.sent_at, t.created_at) AS at
     FROM configuration_transfers t JOIN organizations o ON o.id = t.organization_id
     WHERE (t.organization_id = $1::uuid AND t.status IN ('done', 'cancelled'))
        OR (t.source_id = $1::uuid)
     ORDER BY at DESC, t.id DESC LIMIT ${HISTORY_SHOWN}`,
    [orgId],
  );
  return rows.map((row): FinishedTransfer => {
    const result = row.result as (JsonObject & { expired?: boolean }) | null;
    const received = row.received === true;
    return {
      id: String(row.id),
      direction: received ? "received" : "sent",
      partner: received ? (row.source_name as string | null) : String(row.receiver),
      status: result?.expired ? "expired" : (row.status as FinishedTransfer["status"]),
      at: instant(received ? row.at : row.sent_at),
      result:
        received && row.status === "done" ? (result as unknown as TransferResult | null) : null,
    };
  });
}

export async function transferOverview(ctx: OrgContext): Promise<TransferOverview> {
  await assertAdministrator(ctx);
  await forgetExpiredTransfers();
  await openRecordStore(ctx);
  const [receipts, transfer, receiver, current] = await inOrg(ctx, async (query) => {
    const one = await open(query, ctx.orgId);
    return [
      await receiptsOf(query, ctx.orgId),
      one,
      await receiverOf(query, ctx),
      one?.status === "offered" ? await readItems(query, ctx.orgId) : null,
    ] as const;
  });
  const plan = transfer && current && unpack(transfer.items, { ...receiver, items: current });
  return {
    receipts,
    blockers: {
      modules: receiver.modules.map(
        (name) =>
          fixtureCustomizationPort().definition(ctx.orgId, name).moduleProperties?.pluralLabel ??
          name,
      ),
      tooManyRecords: receiver.records >= TRANSFER_LIMITS.records,
    },
    incoming: transfer && {
      status: transfer.status,
      expiresAt: transfer.expiresAt,
      source: plan
        ? {
            name: transfer.sourceName,
            sentAt: transfer.sentAt,
            preview: {
              written: plan.put.length,
              deleted: plan.remove.length,
              leftOut: transfer.leftOut,
            },
          }
        : null,
    },
    history: await historyOf(ctx.orgId),
  };
}

const usedUp = () =>
  new ConflictError(
    errorText("transferLimit", "This organization has already received three configurations."),
  );
const busy = () =>
  new ConflictError(
    errorText("transferPending", "A configuration is already waiting here. Finish or refuse it."),
  );
const over = () =>
  new NotFoundError(errorText("transferGone", "There is no configuration to take over any more."));

/** A new key takes the place of one that nobody has used. It is returned this one time. */
export async function createTransferKey(ctx: OrgContext): Promise<{ key: string }> {
  await assertAdministrator(ctx);
  await forgetExpiredTransfers();
  const key = randomBytes(32).toString("base64url");
  await inOrg(ctx, async (query) => {
    await query("SELECT pg_advisory_xact_lock(hashtextextended('transfer ' || $1::text, 0))", [
      ctx.orgId,
    ]);
    if ((await receiptsOf(query, ctx.orgId)) >= TRANSFER_LIMITS.receipts) throw usedUp();
    if ((await open(query, ctx.orgId))?.status === "offered") throw busy();
    await query(
      "DELETE FROM configuration_transfers WHERE organization_id = $1 AND status = 'waiting'",
      [ctx.orgId],
    );
    await query(
      `INSERT INTO configuration_transfers (organization_id, key_hash, created_by, expires_at)
       VALUES ($1::uuid, $2, $3::uuid, ${EXPIRES})`,
      [ctx.orgId, hashOf(key), ctx.userId],
    );
  });
  return { key };
}

/** The receiver takes its key back or refuses what was sent. */
export async function cancelTransfer(ctx: OrgContext): Promise<void> {
  await assertAdministrator(ctx);
  await inOrg(ctx, async (query) => {
    const done = await query(
      `UPDATE configuration_transfers SET status = 'cancelled', package = NULL, salt = NULL,
         finished_by = $2::uuid, finished_at = now()
       WHERE organization_id = $1 AND status IN ('waiting', 'offered') RETURNING id`,
      [ctx.orgId, ctx.userId],
    );
    if (!done.length) throw over();
  });
}

const wrongKey = () =>
  new ValidationError({
    key: [errorText("transferKey", "This key is not valid, was already used or is over.")],
  });
async function byKey(query: Query, ctx: OrgContext, key: string, lock = "") {
  const [row] = await query(
    `SELECT t.organization_id, t.id, o.name FROM configuration_transfers t
     JOIN organizations o ON o.id = t.organization_id
     WHERE t.key_hash = $1 AND t.status = 'waiting' AND t.expires_at > now()
       AND o.sandbox_of IS NULL ${lock}`,
    [hashOf(key.trim())],
  );
  if (!row) throw wrongKey();
  if (row.organization_id === ctx.orgId)
    throw new ValidationError({
      key: [errorText("transferOwnKey", "This is the key of this organization itself.")],
    });
  return { orgId: String(row.organization_id), id: String(row.id), name: String(row.name) };
}

/** Whom the key belongs to, so that the sender confirms a name and not a string of letters. */
export async function receiverOfKey(ctx: OrgContext, key: string): Promise<{ name: string }> {
  await assertAdministrator(ctx);
  return { name: (await byKey(drizzleQuery(getDb()), ctx, key)).name };
}

/** Packs the configuration as it is now and hands it to the organization of the key. */
export async function sendConfiguration(ctx: OrgContext, key: string): Promise<{ name: string }> {
  await assertAdministrator(ctx);
  const salt = randomBytes(24).toString("base64url");
  const items = await withOrg(ctx, async (tx) => {
    await ensureReadyTemplates(tx, ctx.orgId);
    return readItems(drizzleQuery(tx), ctx.orgId);
  });
  const all = [...items.values()];
  const records = await inOrg(ctx, (query) =>
    query(
      `SELECT entry_key AS id FROM record_store_entries
       WHERE organization_id = $1 AND kind = 'record' AND entry_key = ANY ($2::text[])`,
      [ctx.orgId, recordIdsIn(all)],
    ),
  );
  return getDb().transaction(async (tx) => {
    const query = drizzleQuery(tx);
    const people = await query("SELECT id FROM users WHERE id = ANY ($1::uuid[])", [uuidsIn(all)]);
    const target = await byKey(query, ctx, key, "FOR UPDATE OF t");
    const content = JSON.stringify(
      pack(
        items,
        salt,
        new Set(people.map(({ id }) => String(id))),
        new Set(records.map(({ id }) => String(id))),
      ),
    );
    if (content.length > TRANSFER_LIMITS.packageBytes)
      throw new ConflictError(
        errorText("transferTooLarge", "This configuration is too large to be copied."),
      );
    await query(
      `UPDATE configuration_transfers SET status = 'offered', source_id = $3::uuid,
         source_name = $4, sent_by = $5::uuid, sent_at = now(), salt = $6, package = $7::jsonb,
         expires_at = ${EXPIRES}
       WHERE organization_id = $1::uuid AND id = $2::uuid`,
      [target.orgId, target.id, ctx.orgId, ctx.orgName, ctx.userId, salt, content],
    );
    return { name: target.name };
  });
}

/**
 * Replaces the configuration of the receiver by the one that was sent: all of it or nothing. The
 * moment it was sent says which one the person confirmed.
 */
export async function receiveConfiguration(
  ctx: OrgContext,
  sentAt: string,
  options: { assertModuleNames?: (module: string, names: ModuleNamePair) => void } = {},
): Promise<TransferResult & { source: string }> {
  await assertAdministrator(ctx);
  await openRecordStore(ctx);
  const [transfer, receipts, receiver] = await inOrg(
    ctx,
    async (query) =>
      [
        await open(query, ctx.orgId),
        await receiptsOf(query, ctx.orgId),
        await receiverOf(query, ctx),
      ] as const,
  );
  if (transfer?.status !== "offered" || transfer.sentAt !== sentAt) throw over();
  if (receipts >= TRANSFER_LIMITS.receipts) throw usedUp();
  if (receiver.records >= TRANSFER_LIMITS.records)
    throw new ConflictError(
      errorText("transferRecords", "An organization with 100,000 records or more cannot receive."),
    );
  assertNoModules(receiver.modules);
  // Made later, they would stand beside those that arrive.
  await withOrg(ctx, (tx) => ensureReadyTemplates(tx, ctx.orgId));
  const result = await applyConfiguration<TransferResult>(ctx, {
    ...options,
    decide(current) {
      // One made since the look above would lose its definition and its records.
      const { modules, moduleNumbers } = madeOf(ctx.orgId);
      assertNoModules(modules);
      const { put, remove } = unpack(transfer.items, {
        ...receiver,
        moduleNumbers,
        items: current,
      });
      return {
        put,
        remove,
        salt: transfer.salt,
        result: { written: put.length, deleted: remove.length, leftOut: transfer.leftOut },
      };
    },
    async also(query, done) {
      const written = await query(
        `UPDATE configuration_transfers SET status = 'done', package = NULL, salt = NULL,
           finished_by = $3::uuid, finished_at = now(), result = $4::jsonb
         WHERE organization_id = $1 AND id = $2::uuid AND status = 'offered' RETURNING id`,
        [ctx.orgId, transfer.id, ctx.userId, JSON.stringify(done)],
      );
      if (!written.length) throw over();
    },
  });
  return { ...result, source: transfer.sourceName };
}
