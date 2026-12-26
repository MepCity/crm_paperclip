import type { OrgTransaction } from "@crm/db/tenancy";
import { pgCode } from "../approvals/shared";
import { widgetPlacementKey } from "../client-code/widget-places";
import { ConflictError, errorText, isAppError } from "../errors";
import { loadedStore, openRecordStore } from "../records/fixture/open-store";
import type { ModuleNamePair } from "../records/made-modules";
import { withOrg, withReservedOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { applyState } from "./apply-state";
import { applyTables, ItemWriteError } from "./apply-tables";
import { assertWidgetPlacements, assertWizardToolChoices } from "./embedded-tools";
import { fingerprint, type Item, type Items, itemsOf } from "./items";
import { TABLE_KINDS } from "./kinds";
import type { JsonObject } from "./marks";
import { assertNoOutsideUses } from "./outside-uses";
import { drizzleQuery, identifier, type Query, readRaw } from "./read";

export interface Decision<T> {
  put: readonly Item[];
  remove: readonly Item[];
  /** The salt the marks inside the items were made with. */
  salt: string;
  result: T;
}
export interface ApplyOptions<T> {
  /** Looks at what the organization has now. It runs again when somebody was faster. */
  decide: (current: Items) => Decision<T>;
  /** Further writes of the same commit, such as the history. */
  also?: (query: Query, result: T) => Promise<void>;
  assertModuleNames?: (module: string, names: ModuleNamePair) => void;
  now?: Date;
}

const OUTDATED = "configurationChanged";
const outdated = () =>
  new ConflictError(
    errorText(
      OUTDATED,
      "The configuration was changed at the same moment. Look at it again and repeat the step.",
    ),
  );

/** The refusal names the item, never what the database said about its values. */
function refusalOf(error: unknown): unknown {
  if (!(error instanceof ItemWriteError)) return error;
  const { item, cause } = error;
  const code = pgCode(cause);
  if (code === "23505")
    return new ConflictError(
      errorText("configurationNameTaken", `“${item.name}” is already in use there.`, {
        name: item.name,
      }),
    );
  if (code?.startsWith("23"))
    return new ConflictError(
      errorText(
        "configurationItemRefused",
        `“${item.name}” does not fit: something it names is missing, or something still names it.`,
        { name: item.name },
      ),
    );
  if (code) return cause;
  const reason = cause instanceof Error ? cause.message : "";
  return new ConflictError(
    errorText("configurationItemInvalid", `“${item.name}” cannot be taken over: ${reason}`, {
      name: item.name,
      reason,
    }),
  );
}

const queryOf =
  (tx: OrgTransaction): Query =>
  async (text, values = []) =>
    (await tx.query(text, [...values])).rows as JsonObject[];

const inTables = new Set(TABLE_KINDS.map(({ kind }) => kind));
const states = (items: Items, salt: string) =>
  new Map(
    [...items].flatMap(([id, item]) =>
      inTables.has(item.kind) ? [[id, fingerprint(item, salt)] as const] : [],
    ),
  );

async function lockRows(query: Query, orgId: string, items: readonly Item[]) {
  for (const kind of TABLE_KINDS) {
    const keys = items.filter((item) => item.kind === kind.kind).map(({ key }) => key);
    const [column = "id"] = kind.primaryKey;
    if (keys.length)
      await query(
        `SELECT 1 FROM ${identifier(kind.table)}
         WHERE organization_id = $1 AND ${identifier(column)}::text = ANY ($2::text[])
         ORDER BY ${identifier(column)} FOR UPDATE`,
        [orgId, keys],
      );
  }
}

/**
 * Writes items into an organization: tables and record store in one transaction, all of them or
 * none. Whatever was decided holds for the state it is written to.
 */
export async function applyConfiguration<T>(
  ctx: OrgContext,
  { decide, also, assertModuleNames = () => {}, now = new Date() }: ApplyOptions<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    await openRecordStore(ctx);
    const store = loadedStore(ctx.orgId);
    // Asked before the unit, which the answer would wait for, as when a field is deleted by hand.
    const present = await withOrg(ctx, async (tx) =>
      itemsOf(await readRaw(drizzleQuery(tx), ctx.orgId)),
    );
    await assertNoOutsideUses(ctx, present, decide(present));
    const running = store?.startUnit(async () => {
      const current = await withReservedOrg(ctx, async (tx) =>
        itemsOf(await readRaw(drizzleQuery(tx), ctx.orgId)),
      );
      const { put, remove, salt, result } = decide(current);
      const before = states(current, salt);
      const job = { orgId: ctx.orgId, actorId: ctx.userId, now, put, remove, current, salt };
      assertWidgetPlacements(current, put, remove);
      await assertWizardToolChoices(ctx, current, put);
      applyState(store, { ...job, assertModuleNames });
      store.alsoInCommit(async (tx) => {
        const query = queryOf(tx);
        if (
          [...put, ...remove].some(({ kind }) => ["widget", "blueprint", "wizard"].includes(kind))
        )
          await query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
            widgetPlacementKey(ctx.orgId),
          ]);
        await lockRows(query, ctx.orgId, [...put, ...remove]);
        // The record store refuses by itself when somebody was faster; the tables do not.
        const held = states(itemsOf(await readRaw(query, ctx.orgId)), salt);
        if (held.size !== before.size || [...held].some(([id, state]) => before.get(id) !== state))
          throw outdated();
        await applyTables(query, job);
        await query(
          `INSERT INTO access_versions (organization_id, version) VALUES ($1::uuid, 1)
           ON CONFLICT (organization_id) DO UPDATE SET version = access_versions.version + 1`,
          [ctx.orgId],
        );
        await also?.(query, result);
      });
      return result;
    });
    if (!running) throw new Error("Configuration is applied to stored organizations only.");
    try {
      return await running;
    } catch (error) {
      if (attempt < 2 && isAppError(error) && error.messageKey === OUTDATED) continue;
      throw refusalOf(error);
    }
  }
}
