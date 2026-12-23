import type { OrgContext } from "../../tenancy/types";
import type { BookingCalendar } from "../booking";
import { createSeedState } from "./seed-state";
import { FixtureStore, type RecordState, type StorePersistence } from "./store";

const storeKey = Symbol.for("mepcity.records.fixture.stores");
const openingKey = Symbol.for("mepcity.records.fixture.opening");
const persistenceKey = Symbol.for("mepcity.records.persistence");
/** Installed once per process by the application; the pure in-memory adapter has none. */
export interface RecordPersistence {
  open(
    ctx: OrgContext,
    now: () => Date,
  ): Promise<{ state: RecordState; persistence: StorePersistence }>;
  /** Opening hours, holidays and the unavailable times that end after `from`. */
  bookingCalendar?(ctx: OrgContext, from: Date): Promise<BookingCalendar>;
}
const runtime = globalThis as typeof globalThis & {
  [storeKey]?: Map<string, FixtureStore>;
  [openingKey]?: Map<string, Promise<void>>;
  [persistenceKey]?: RecordPersistence;
};
runtime[storeKey] ??= new Map();
runtime[openingKey] ??= new Map();
const stores = runtime[storeKey];
const opening = runtime[openingKey];

export function installRecordPersistence(persistence: RecordPersistence | undefined): void {
  runtime[persistenceKey] = persistence;
}

/** The organization's store, or undefined while its durable state still has to be loaded. */
export function readyStore(ctx: OrgContext, now: () => Date): FixtureStore | undefined {
  const store = stores.get(ctx.orgId);
  if (runtime[persistenceKey]) return store?.persistence && !store.stale ? store : undefined;
  if (store) return store;
  const created = new FixtureStore(createSeedState(ctx.userId, now()));
  stores.set(ctx.orgId, created);
  return created;
}

/** The organization's calendar as the application keeps it; undefined in plain memory. */
export const storedBookingCalendar = (ctx: OrgContext, from: Date) =>
  runtime[persistenceKey]?.bookingCalendar?.(ctx, from);

/** The store as last loaded; a running unit sees its own changes through it. */
export function loadedStore(orgId: string): FixtureStore | undefined {
  return stores.get(orgId);
}

/** Loads the organization once per process; concurrent first requests share the same load. */
export async function openRecordStore(ctx: OrgContext, now = () => new Date()): Promise<void> {
  const persistence = runtime[persistenceKey];
  if (!persistence) return;
  const store = stores.get(ctx.orgId);
  if (store?.persistence) return store.stale ? store.refresh() : undefined;
  let pending = opening.get(ctx.orgId);
  if (!pending) {
    pending = persistence
      .open(ctx, now)
      .then(async (opened) => {
        const store = new FixtureStore(opened.state, opened.persistence);
        // Submits what a crash left between a commit and its approval request.
        await store.refresh();
        stores.set(ctx.orgId, store);
      })
      .finally(() => opening.delete(ctx.orgId));
    opening.set(ctx.orgId, pending);
  }
  return pending;
}

/** Drops every loaded organization, as a process restart does. Tests only. */
export function forgetRecordStoresForTests(): void {
  stores.clear();
}
