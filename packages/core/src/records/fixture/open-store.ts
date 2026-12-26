import type { OrgContext } from "../../tenancy/types";
import type { BookingCalendar } from "../booking";
import type { ServiceAccess } from "./deferred-service";
import { createSeedState } from "./seed-state";
import { FixtureStore, type LoadedState, type RecordUnit, type StorePersistence } from "./store";

const storeKey = Symbol.for("mepcity.records.fixture.stores");
const openingKey = Symbol.for("mepcity.records.fixture.opening");
const persistenceKey = Symbol.for("mepcity.records.persistence");
/** Installed once per process by the application; the pure in-memory adapter has none. */
export interface RecordPersistence {
  open(ctx: OrgContext, now: () => Date): Promise<LoadedState & { persistence: StorePersistence }>;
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

/**
 * The organization's store, or undefined while its durable state still has to be loaded. It may
 * lack what another process has just stored: a reader calls `openRecordStore` first.
 */
export function readyStore(ctx: OrgContext, now: () => Date): FixtureStore | undefined {
  const store = stores.get(ctx.orgId);
  if (runtime[persistenceKey]) return store?.persistence ? store : undefined;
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

/**
 * Loads the organization once per process; concurrent first requests share the same load. Later
 * calls ask the database whether another process has written since, and load only that. Inside a
 * write unit nothing is asked: the unit keeps the state it started on.
 */
export async function openRecordStore(ctx: OrgContext, now = () => new Date()): Promise<void> {
  const persistence = runtime[persistenceKey];
  if (!persistence) return;
  const store = stores.get(ctx.orgId);
  if (store?.persistence) return store.freshen();
  const underWay = opening.get(ctx.orgId);
  if (underWay) {
    await underWay;
    // That load may have read the database before this caller came.
    return stores.get(ctx.orgId)?.freshen();
  }
  const pending = persistence
    .open(ctx, now)
    .then(async (opened) => {
      const store = new FixtureStore(opened.state, opened.persistence, opened.revision);
      // Submits what a crash left between a commit and its approval request.
      await store.refresh();
      stores.set(ctx.orgId, store);
    })
    .finally(() => opening.delete(ctx.orgId));
  opening.set(ctx.orgId, pending);
  return pending;
}

/** A service that rests longer is taken for one of another request, which reads anew. */
const RESTING_MS = 5_000;
/** A service in steady use reads anew after this long: nothing may stay on one state for good. */
const LONGEST_READER_MS = 60_000;
/** Reads that go on for a while and let others work meanwhile; they keep one state to the end. */
const LONG_READS: ReadonlySet<string> = new Set([
  "findDuplicateGroups",
  ...["openView", "scan", "list", "readAll", "count", "summarize", "search"],
]);
/** Those whose result is worked out while it is read, on the same state. */
const READ_LATER: ReadonlySet<string> = new Set(["openView", "scan"]);

/**
 * How a record service of durable storage is used (`deferredService`): its first call makes the
 * state current, and its next ones stay on that state, so the pages of a list fit together. A
 * commit of this process shows at once, as it does in plain memory. Undefined where a service
 * works on the store directly: in plain memory and inside a write unit.
 */
export function storedServiceAccess<T extends object>(
  ctx: OrgContext,
  now: () => Date,
  build: () => T,
  freshReads = false,
): ServiceAccess<T> | undefined {
  if (!runtime[persistenceKey] || stores.get(ctx.orgId)?.inUnit) return undefined;
  stores.get(ctx.orgId)?.memberIds.add(ctx.userId);
  let service: T | undefined;
  let store: FixtureStore | undefined;
  let reader: RecordUnit | undefined;
  let opening: Promise<void> | undefined;
  let running = 0;
  let rested = 0;
  let opened = 0;
  const open = async () => {
    const start = Date.now();
    await (store ? store.freshen() : openRecordStore(ctx, now));
    store ??= stores.get(ctx.orgId);
    if (!store) throw new Error("Record state is unavailable");
    service ??= store.reading(store.reader(), build);
    // Inside a write unit nothing was asked, so the next call outside of it has to.
    reader = store.inUnit ? undefined : store.reader();
    opened = start;
  };
  const isOpen = () =>
    store?.inUnit
      ? service !== undefined
      : !freshReads &&
        reader !== undefined &&
        Date.now() - opened < LONGEST_READER_MS &&
        (running > 0 || Date.now() - rested < RESTING_MS);
  return {
    direct() {
      if (!readyStore(ctx, now)) return undefined;
      service ??= build();
      return service;
    },
    async call(name, work) {
      if (!isOpen()) {
        opening ??= open().finally(() => {
          opening = undefined;
        });
        await opening;
      }
      const [current, target] = [store, service];
      if (!current || !target) throw new Error("Record state is unavailable");
      const kept = reader ?? current.reader();
      const own = LONG_READS.has(name) ? current.longReader(kept) : kept;
      running++;
      try {
        const result = await current.reading(own, () => work(target));
        return READ_LATER.has(name)
          ? keeping(result, (step) => current.reading(own, step))
          : result;
      } finally {
        running--;
        rested = Date.now();
      }
    },
  };
}

/** Lets a result that is worked out while it is read do so on the state of its call. */
function keeping(result: unknown, on: <R>(step: () => R) => R): unknown {
  if (typeof result !== "object" || result === null || !(Symbol.iterator in result)) return result;
  const rows = result as Iterable<unknown>;
  return {
    *[Symbol.iterator]() {
      const steps = rows[Symbol.iterator]();
      for (let step = on(() => steps.next()); !step.done; step = on(() => steps.next()))
        yield step.value;
    },
  };
}

/** Drops an organization that no longer exists. */
export function forgetRecordStore(orgId: string): void {
  stores.delete(orgId);
}

/** Drops every loaded organization, as a process restart does. Tests only. */
export function forgetRecordStoresForTests(): void {
  stores.clear();
}
