import { AsyncLocalStorage } from "node:async_hooks";
import { createDb } from "@crm/db";
import {
  createRecordStoreRepository,
  type RecordStoreRepository,
  RecordStoreStaleError,
  RecordStoreUnknownOutcomeError,
} from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { ConflictError } from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import type { RecordPersistence } from "../fixture/open-store";
import { createSeedState } from "../fixture/seed-state";
import type { RecordState, RecordUnit, StorePersistence } from "../fixture/store";
import { restoreState, stateChanges } from "./state";

export { installRecordPersistence } from "../fixture/open-store";

export interface RecordPersistenceOptions {
  repository: () => Promise<RecordStoreRepository>;
  /** Synthetic records for organizations stored for the first time. */
  demoRecords: boolean;
  /** Member who owns the first state; the first caller may be a system actor. */
  firstUser: (ctx: OrgContext) => Promise<string>;
}

/** Write-through storage of the in-memory record engine (ADR 0020). */
export function createRecordPersistence(options: RecordPersistenceOptions): RecordPersistence {
  const load = async (orgId: string) => {
    const stored = await (await options.repository()).load(orgId);
    return stored && { state: restoreState(stored.entries), revision: stored.revision };
  };
  const openStored = async (
    ctx: OrgContext,
    now: () => Date,
  ): Promise<{ state: RecordState; revision: number }> => {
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
    async open(ctx, now) {
      const opened = await openStored(ctx, now);
      let revision = opened.revision;
      const persistence: StorePersistence = {
        units: new AsyncLocalStorage<RecordUnit>(),
        async commit(before, after) {
          const changes = stateChanges(before, after);
          if (!changes.upserts.length && !changes.deletes.length) return;
          try {
            revision = await (await options.repository()).commit(ctx.orgId, revision, changes);
          } catch (error) {
            console.error("Record change was not stored", error);
            if (error instanceof RecordStoreStaleError)
              throw new ConflictError("The data changed in the meantime. Try again.");
            throw error;
          }
        },
        outdated: (error) =>
          error instanceof ConflictError || error instanceof RecordStoreUnknownOutcomeError,
        async reload() {
          const stored = await load(ctx.orgId);
          if (!stored) throw new Error("Record state is unavailable");
          revision = stored.revision;
          return stored.state;
        },
      };
      return { state: opened.state, persistence };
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
