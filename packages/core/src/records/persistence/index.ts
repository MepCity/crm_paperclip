import { AsyncLocalStorage } from "node:async_hooks";
import { createDb } from "@crm/db";
import {
  createRecordStoreRepository,
  type RecordStoreRepository,
  RecordStoreStaleError,
  RecordStoreUnknownOutcomeError,
} from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import {
  clearActivityReminders,
  removedReminderActivities,
} from "../../activity-automation/reminder-cleanup";
import { readBookingCalendar } from "../../calendar/booking-calendar";
import { RecordsChangedError } from "../../errors";
import { systemOrgContext } from "../../tenancy";
import type { OrgContext } from "../../tenancy/types";
import { renameStoredBindings } from "../fixture/field-uses";
import { openRecordStore, type RecordPersistence } from "../fixture/open-store";
import { createSeedState } from "../fixture/seed-state";
import type { CommitWork, LoadedState, RecordUnit, StorePersistence } from "../fixture/store";
import type { RecordWriteObserver, WriteOrigin } from "../write-observer";
import { advancedState, restoreState, stateChanges, stateChangesInTurns } from "./state";

export { installRecordPersistence } from "../fixture/open-store";

export interface RecordPersistenceOptions {
  repository: () => Promise<RecordStoreRepository>;
  /** Synthetic records for organizations stored for the first time. */
  demoRecords: boolean;
  /** Member who owns the first state; the first caller may be a system actor. */
  firstUser: (ctx: OrgContext) => Promise<string>;
  /** The observer of ordinary writes, for deliveries that outlived their request. */
  writeObserver?: (actor: OrgContext, origin?: WriteOrigin) => RecordWriteObserver;
}

/** Write-through storage of the in-memory record engine (ADR 0020). */
export function createRecordPersistence(options: RecordPersistenceOptions): RecordPersistence {
  // The context of the installation: no request, transaction or record unit.
  const detached = AsyncLocalStorage.snapshot();
  const load = async (orgId: string): Promise<LoadedState | null> => {
    const stored = await (await options.repository()).load(orgId);
    return stored && { state: restoreState(stored.entries), revision: stored.revision };
  };
  const openStored = async (ctx: OrgContext, now: () => Date): Promise<LoadedState> => {
    const stored = await load(ctx.orgId);
    if (stored) return stored;
    const state = createSeedState(await options.firstUser(ctx), now(), options.demoRecords);
    const repository = await options.repository();
    if (await repository.initialize(ctx.orgId, stateChanges(undefined, state).upserts))
      return { state, revision: 1 };
    // Another process stored the first state in the meantime; its records win.
    const winner = await load(ctx.orgId);
    if (!winner) throw new Error("Record state is unavailable");
    return winner;
  };
  return {
    bookingCalendar: readBookingCalendar,
    async open(ctx, now) {
      const opened = await openStored(ctx, now);
      let locked = false;
      const persistence: StorePersistence = {
        units: new AsyncLocalStorage<RecordUnit>(),
        async commit(before, after, revision, also, onStored) {
          const changes = await stateChangesInTurns(before, after);
          if (!changes.upserts.length && !changes.deletes.length && !also) return revision;
          try {
            const repository = await options.repository();
            const activities = removedReminderActivities(changes.deletes);
            const alongside: CommitWork | undefined =
              activities.length || onStored
                ? async (tx) => {
                    if (onStored) {
                      const { rows } = await tx.query<{ at: string }>(
                        "select to_jsonb(now()) #>> '{}' as at",
                      );
                      onStored(rows[0]?.at ?? null);
                    }
                    if (activities.length) await clearActivityReminders(tx, ctx.orgId, activities);
                    await also?.(tx);
                  }
                : also;
            return await repository.commit(ctx.orgId, revision, changes, locked, alongside);
          } catch (error) {
            if (error instanceof RecordStoreStaleError) throw new RecordsChangedError();
            // The caller knows what its own writes were about.
            if (!also) console.error("Record change was not stored", error);
            throw error;
          }
        },
        renameField: (tx, rename) => renameStoredBindings(tx, ctx.orgId, rename),
        async exclusively(work) {
          return (await options.repository()).exclusive(ctx.orgId, async () => {
            locked = true;
            try {
              return await work();
            } finally {
              locked = false;
            }
          });
        },
        outdated: (error) =>
          error instanceof RecordsChangedError || error instanceof RecordStoreUnknownOutcomeError,
        observer: (actor, origin) => options.writeObserver?.(actor, origin),
        detached: (work) => detached(work),
        async head() {
          const head = await (await options.repository()).head(ctx.orgId);
          if (!head) throw new Error("Record state is unavailable");
          return head;
        },
        async load({ state, revision }) {
          const delta = await (await options.repository()).changesSince(ctx.orgId, revision);
          if (delta)
            return { state: advancedState(state, revision, delta), revision: delta.revision };
          const stored = await load(ctx.orgId);
          if (!stored) throw new Error("Record state is unavailable");
          return stored;
        },
      };
      return { ...opened, persistence };
    },
  };
}

/**
 * Repository on the dedicated restricted connection. A missing or unsafe connection fails every
 * record operation; neither memory nor the identity connection replaces it.
 */
export function recordStoreFromEnvironment(): () => Promise<RecordStoreRepository> {
  let shared: Promise<RecordStoreRepository> | undefined;
  return () => {
    shared ??= (async () => {
      const url = process.env.CRM_DATABASE_URL;
      if (!url) throw new Error("CRM persistence is unavailable: CRM_DATABASE_URL is not set");
      const db = createDb(url);
      try {
        return createRecordStoreRepository(await createTenantDatabase(db.$client, []));
      } catch (error) {
        await db.$client.end();
        throw error;
      }
    })().catch((error) => {
      shared = undefined;
      throw error;
    });
    return shared;
  };
}

/**
 * Finishes writes whose observers had not run when the last process ended, without waiting for a
 * request that opens the organization. Repeats while the database is unreachable.
 */
export async function recoverPendingWrites(options: {
  repository: () => Promise<Pick<RecordStoreRepository, "has">>;
  organizations: () => Promise<readonly string[]>;
  retryMs?: number;
}): Promise<void> {
  for (let left: readonly string[] | undefined; left === undefined || left.length > 0; ) {
    const failed: string[] = [];
    try {
      const repository = await options.repository();
      left ??= await options.organizations();
      for (const orgId of left) {
        try {
          if (await repository.has(orgId, "event")) await openRecordStore(systemOrgContext(orgId));
        } catch (error) {
          console.error("Pending record writes were not recovered", error);
          failed.push(orgId);
        }
      }
      left = failed;
    } catch (error) {
      console.error("Pending record writes were not recovered", error);
    }
    if (!left || left.length > 0)
      await new Promise((resolve) => setTimeout(resolve, options.retryMs ?? 5_000).unref());
  }
}
