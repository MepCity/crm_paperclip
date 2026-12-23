import type { AsyncLocalStorage } from "node:async_hooks";
import type { BlueprintMembership, StoredBlueprint } from "../../blueprints/model";
import type { InMemorySchemaCoordinator } from "../../customization/coordinator";
import type { StoredCustomization } from "../../customization/memory";
import { errorText, RecordLockedForApprovalError, RecordsChangedError } from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import type { BookingPreferences } from "../booking";
import type { CpqRule } from "../cpq/model";
import type { StoredCurrency } from "../currencies";
import type { RecordHistoryEvent } from "../history";
import type { LockState } from "../locking";
import type { MadeModule } from "../made-modules";
import type { ScoringRule } from "../scoring";
import type { Segmentation } from "../segmentation";
import type { TaxDefinition } from "../tax";
import type { Territory, TerritoryRun, TerritorySettings } from "../territories";
import type { AssignmentThreshold } from "../thresholds";
import type {
  RecordMoves,
  RecordSet,
  RecordWriteEvent,
  RecordWriteObserver,
  WriteOrigin,
} from "../write-observer";
import type { CustomView } from "./custom-views";
import type { fixtureHistoryReader } from "./history-read";
import type { FixtureModuleStore } from "./hooks";
import type { ModuleKanbanState } from "./kanban-views";
import type { RecordLinks } from "./links";
import type { DeletionManifest } from "./recycle-bin";
import type { Tallies } from "./thresholds";
import { VersionedMap } from "./versioned-map";

/**
 * What the write observers still have to hear about one commit. Stored in that commit, so a
 * crash cannot lose it; removed once the observers are done.
 */
export interface PendingWrites {
  id: string;
  actor: OrgContext;
  /** What the observer was made for, when it was not a member's ordinary write. */
  origin?: WriteOrigin;
  writes: readonly RecordWriteEvent[];
  deletions: readonly RecordSet[];
  /** Absent in entries stored before restores were announced. */
  restored?: readonly RecordSet[];
  /** False while the records wait for their approval request; they are locked until then. */
  submitted: boolean;
  /** Failed deliveries to `afterWrite` and `afterDelete`. */
  attempts: number;
}

/** Everything a write may change. Commits replace these collections, never edit them in place. */
export interface RecordState extends LockState {
  modules: Map<string, FixtureModuleStore>;
  history: Map<string, RecordHistoryEvent>;
  sequence: number;
  deletions: Map<string, DeletionManifest>;
  kanban: Map<string, ModuleKanbanState>;
  /** Fields, layouts, labels and conversion mapping of the organization, by module. */
  customization: ReadonlyMap<string, StoredCustomization>;
  /** Modules the administrators made, by API name; a deleted one stays as a tombstone. */
  made: ReadonlyMap<string, MadeModule>;
  views: ReadonlyMap<string, CustomView>;
  /** By ISO code; empty until the home currency is confirmed. */
  currencies: ReadonlyMap<string, StoredCurrency>;
  /** Many-to-many relations between records of two modules. */
  links: RecordLinks;
  /** The tax list under the key `list`; no entry means the default list of `records/tax.ts`. */
  taxes: ReadonlyMap<string, readonly TaxDefinition[]>;
  /** How appointments are booked, under the key `preferences`; no entry means the defaults. */
  booking: ReadonlyMap<string, BookingPreferences>;
  scoringRules: ReadonlyMap<string, ScoringRule>;
  segmentations: ReadonlyMap<string, Segmentation>;
  territories: ReadonlyMap<string, Territory>;
  /** Under the key `settings`; no entry means that territories were never used. */
  territorySettings: ReadonlyMap<string, TerritorySettings>;
  /** The last run of the territory rules over stored records, under the key `run`. */
  territoryRun: ReadonlyMap<string, TerritoryRun>;
  thresholds: ReadonlyMap<string, AssignmentThreshold>;
  /** Rules around the product lines of documents, by id. */
  cpqRules: ReadonlyMap<string, CpqRule>;
  /** What people with a threshold were given lately, by module and person. */
  tallies: Tallies;
  /** Processes records move through, by id. */
  blueprints: ReadonlyMap<string, StoredBlueprint>;
  /** Records inside a blueprint, by `module:recordId`. */
  blueprintRecords: ReadonlyMap<string, BlueprintMembership>;
  /** When a unit of `atomically` was stored, by the name it was given (`markUnit`). */
  unitMarks: ReadonlyMap<string, string>;
  events: Map<string, PendingWrites>;
}

interface Notice {
  observer: RecordWriteObserver;
  entry: PendingWrites;
}

export interface RecordUnit {
  state: RecordState;
  open: boolean;
  /** Runs many writes, so their copies of the collections are versions of one map. */
  long?: boolean;
  notice?: Notice;
}

/** The state of a finished unit with plain maps, which the rest of the application works with. */
function released(state: RecordState): RecordState {
  const plain = <K, V>(map: Map<K, V>) => (map instanceof VersionedMap ? map.release() : map);
  let { modules } = state;
  for (const [name, store] of state.modules) {
    if (!(store.records instanceof VersionedMap)) continue;
    if (modules === state.modules) modules = new Map(modules);
    modules.set(name, { ...store, records: plain(store.records) });
  }
  return {
    ...state,
    modules,
    history: plain(state.history),
    deletions: plain(state.deletions),
  };
}

/**
 * Looked up at run time, as in the schema coordinator: the component catalogue runs this store in
 * the browser, which has no async context.
 */
function memoryUnits(): AsyncLocalStorage<RecordUnit> | undefined {
  const hooks = globalThis.process?.getBuiltinModule?.("node:async_hooks");
  return hooks && new hooks.AsyncLocalStorage<RecordUnit>();
}

/** Durable side of one organization's store (ADR 0020); absent in the pure in-memory adapter. */
export interface StorePersistence {
  units: AsyncLocalStorage<RecordUnit>;
  /** Resolves only after the change is durable. */
  commit(before: RecordState, after: RecordState): Promise<void>;
  /** Runs `work` while no other process can commit; only from the store's own write queue. */
  exclusively<T>(work: () => Promise<T>): Promise<T>;
  /** Whether memory can no longer be trusted to match the database after this failure. */
  outdated(error: unknown): boolean;
  reload(): Promise<RecordState>;
  /** The application's observer for writes whose own service is gone (after a restart). */
  observer(actor: OrgContext, origin?: WriteOrigin): RecordWriteObserver | undefined;
  /** Runs observers outside the caller's transaction and unit. */
  detached<T>(work: () => T): T;
}

const movesOf = (entry: PendingWrites): RecordMoves => ({
  deleted: entry.deletions,
  restored: entry.restored ?? [],
});

const DELIVERY_ATTEMPTS = 10;
const RETRY_MS = 5_000;
const LONGEST_RETRY_MS = 300_000;

/** `before` with the id counters of `after`: an id that was given out is never given out again. */
export function undone(before: RecordState, after: RecordState): RecordState {
  const modules = new Map(before.modules);
  for (const [name, store] of after.modules) {
    const prior = before.modules.get(name);
    if (prior === store) continue;
    modules.set(name, {
      ...(prior ?? { records: new Map() }),
      nextId: store.nextId,
      ...(store.nextAutoNumber === undefined ? {} : { nextAutoNumber: store.nextAutoNumber }),
      ...(store.addedAutoNumbers === undefined ? {} : { addedAutoNumbers: store.addedAutoNumbers }),
    });
  }
  return { ...before, modules, sequence: after.sequence };
}

/**
 * One organization's record state. Without persistence a write runs synchronously on the state.
 * With it, writes queue up one at a time: each works on its own copy, is stored, and only then
 * becomes visible, so a failed store leaves nothing to undo and readers never see it. The
 * observer's `submit` also runs before the change becomes visible and before the next write.
 */
export class FixtureStore {
  schema?: InMemorySchemaCoordinator;
  memberIds = new Set<string>();
  deduplicating = new Set<string>();
  cursors: Parameters<typeof fixtureHistoryReader>[6] = new Map();
  /** Set after a failure that leaves the stored state unknown; the next use reloads. */
  stale = false;
  private committed: RecordState;
  private tail: Promise<unknown> = Promise.resolve();
  private delivering = new Set<string>();
  private retry: ReturnType<typeof setTimeout> | undefined;
  private retryMs = RETRY_MS;
  private readonly units: AsyncLocalStorage<RecordUnit> | undefined;
  /** Units of plain memory that run or wait; every other write waits for them. */
  private memoryUnitsOpen = 0;

  constructor(
    state: RecordState,
    readonly persistence?: StorePersistence,
  ) {
    this.committed = state;
    this.units = persistence ? persistence.units : memoryUnits();
  }

  private unit(): RecordUnit | undefined {
    const unit = this.units?.getStore();
    return unit?.open ? unit : undefined;
  }
  private get current(): RecordState {
    return this.unit()?.state ?? this.committed;
  }
  get modules() {
    return this.current.modules;
  }
  set modules(value) {
    this.current.modules = value;
  }
  get history() {
    return this.current.history;
  }
  set history(value) {
    this.current.history = value;
  }
  get sequence() {
    return this.current.sequence;
  }
  set sequence(value) {
    this.current.sequence = value;
  }
  get deletions() {
    return this.current.deletions;
  }
  set deletions(value) {
    this.current.deletions = value;
  }
  get kanban() {
    return this.current.kanban;
  }
  set kanban(value) {
    this.current.kanban = value;
  }

  get customization() {
    return this.current.customization;
  }
  set customization(value) {
    this.current.customization = value;
  }
  get made() {
    return this.current.made;
  }
  set made(value) {
    this.current.made = value;
  }
  get views() {
    return this.current.views;
  }
  set views(value) {
    this.current.views = value;
  }
  get currencies() {
    return this.current.currencies;
  }
  set currencies(value) {
    this.current.currencies = value;
  }
  get links() {
    return this.current.links;
  }
  set links(value) {
    this.current.links = value;
  }
  get taxes() {
    return this.current.taxes;
  }
  set taxes(value) {
    this.current.taxes = value;
  }
  get locking() {
    return this.current.locking;
  }
  set locking(value) {
    this.current.locking = value;
  }
  get locks() {
    return this.current.locks;
  }
  set locks(value) {
    this.current.locks = value;
  }
  get booking() {
    return this.current.booking;
  }
  set booking(value) {
    this.current.booking = value;
  }
  get scoringRules() {
    return this.current.scoringRules;
  }
  set scoringRules(value) {
    this.current.scoringRules = value;
  }
  get segmentations() {
    return this.current.segmentations;
  }
  set segmentations(value) {
    this.current.segmentations = value;
  }
  get territories() {
    return this.current.territories;
  }
  set territories(value) {
    this.current.territories = value;
  }
  get territorySettings() {
    return this.current.territorySettings;
  }
  set territorySettings(value) {
    this.current.territorySettings = value;
  }
  get territoryRun() {
    return this.current.territoryRun;
  }
  set territoryRun(value) {
    this.current.territoryRun = value;
  }
  get thresholds() {
    return this.current.thresholds;
  }
  set thresholds(value) {
    this.current.thresholds = value;
  }
  get cpqRules() {
    return this.current.cpqRules;
  }
  set cpqRules(value) {
    this.current.cpqRules = value;
  }
  get tallies() {
    return this.current.tallies;
  }
  set tallies(value) {
    this.current.tallies = value;
  }
  get blueprints() {
    return this.current.blueprints;
  }
  set blueprints(value) {
    this.current.blueprints = value;
  }
  get blueprintRecords() {
    return this.current.blueprintRecords;
  }
  set blueprintRecords(value) {
    this.current.blueprintRecords = value;
  }
  get unitMarks() {
    return this.current.unitMarks;
  }
  set unitMarks(value) {
    this.current.unitMarks = value;
  }
  get events() {
    return this.current.events;
  }
  set events(value) {
    this.current.events = value;
  }

  /** Whether a unit of many writes is running for the caller. */
  get inLongUnit(): boolean {
    return this.unit()?.long === true;
  }
  /** A copy of a collection for one write; within a long unit it costs what the write changes. */
  fork<K, V>(map: Map<K, V>): Map<K, V> {
    if (map instanceof VersionedMap) return map.fork();
    return this.inLongUnit ? VersionedMap.from(map) : new Map(map);
  }

  /** Whether the record's write, delete or restore still waits for its approval request. */
  awaitsApproval(recordId: string): boolean {
    for (const entry of this.current.events.values())
      if (
        !entry.submitted &&
        (entry.writes.some((write) => write.record.id === recordId) ||
          [...entry.deletions, ...(entry.restored ?? [])].some((set) => set.ids.includes(recordId)))
      )
        return true;
    return false;
  }

  /**
   * Tells the observer about writes, deletes and restores of the running commit, once they are
   * stored. False without persistence: then the caller notifies it.
   */
  announce(
    observer: RecordWriteObserver,
    actor: OrgContext,
    writes: readonly RecordWriteEvent[],
    { deleted, restored }: RecordMoves,
  ): boolean {
    const unit = this.unit();
    if (!unit || !this.persistence) return false;
    if (unit.notice && unit.notice.observer !== observer)
      throw new Error("The writes of one commit report to one observer.");
    const { orgId, orgSlug, orgName, userId, role, timeZone, orgTimeZone } = actor;
    const entry = unit.notice?.entry ?? {
      id: crypto.randomUUID(),
      actor: {
        orgId,
        orgSlug,
        orgName,
        userId,
        role,
        ...(timeZone ? { timeZone } : {}),
        ...(orgTimeZone ? { orgTimeZone } : {}),
      },
      ...(observer.origin ? { origin: observer.origin } : {}),
      writes: [],
      deletions: [],
      restored: [],
      submitted: true,
      attempts: 0,
    };
    unit.notice = {
      observer,
      entry: {
        ...entry,
        writes: [...entry.writes, ...writes],
        deletions: [...entry.deletions, ...deleted],
        restored: [...(entry.restored ?? []), ...restored],
        submitted: entry.submitted && !observer.submit,
      },
    };
    return true;
  }

  /**
   * Runs one synchronous write; with persistence the promise resolves after the commit. `work`
   * runs again when another process wrote first.
   */
  transact<T>(work: () => T): T | Promise<T> {
    if (this.unit()) return work();
    if (this.persistence) return this.run(work);
    return this.memoryUnitsOpen ? this.exclusive(async () => work()) : work();
  }

  /**
   * Runs several writes as one commit; like `transact`, `work` can run again. Undefined inside
   * another unit and without persistence.
   */
  startUnit<T>(work: () => Promise<T>): Promise<T> | undefined {
    if (!this.persistence || this.unit()) return undefined;
    return this.run(work, true);
  }

  /**
   * The same for plain memory: nobody sees the writes of `work` before all of them are done, no
   * other write gets between them, and a failure leaves none.
   */
  startMemoryUnit<T>(work: () => Promise<T>): Promise<T> | undefined {
    const { units } = this;
    if (!units || this.persistence || this.unit()) return undefined;
    this.memoryUnitsOpen++;
    return this.exclusive(async () => {
      const unit: RecordUnit = { state: { ...this.committed }, open: true, long: true };
      try {
        const result = await units.run(unit, work);
        this.committed = released(unit.state);
        return result;
      } finally {
        unit.open = false;
        this.memoryUnitsOpen--;
      }
    });
  }

  /** Loads the stored state again if needed and finishes what a crash or an outage left open. */
  refresh(): Promise<void> {
    return this.exclusive(() => this.prepare());
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = this.tail.then(work);
    this.tail = result.catch(() => undefined);
    return result;
  }

  private async prepare(): Promise<void> {
    const { persistence } = this;
    if (!persistence) return;
    if (this.stale) {
      this.committed = await persistence.reload();
      this.stale = false;
    }
    for (const entry of [...this.committed.events.values()]) {
      if (this.delivering.has(entry.id)) continue;
      const observer = persistence.observer(entry.actor, entry.origin);
      if (!observer) continue;
      if (!entry.submitted) {
        try {
          await persistence.detached(async () => observer.submit?.(entry.writes, movesOf(entry)));
          const events = new Map(this.committed.events).set(entry.id, {
            ...entry,
            submitted: true,
          });
          const next = { ...this.committed, events };
          await persistence.commit(this.committed, next);
          this.committed = next;
        } catch (error) {
          // Another process may just be finishing the same writes; that is not worth a log line.
          if (!(error instanceof RecordsChangedError))
            console.error("Stored record writes are still waiting for approval", error);
          this.scheduleRetry();
          if (!persistence.outdated(error)) continue;
          this.stale = true;
          return;
        }
      }
      // Not awaited: these observers write records, and that waits for this turn to end.
      this.delivering.add(entry.id);
      void this.deliver(entry.id, observer);
    }
  }

  /** After a commit with an unknown or refused outcome; on failure the next use tries again. */
  private async reload(): Promise<void> {
    this.stale = true;
    await this.prepare().catch((error) => console.error("Record state was not reloaded", error));
  }

  private scheduleRetry(): void {
    if (this.retry) return;
    this.retry = setTimeout(() => {
      this.retry = undefined;
      this.refresh().catch(() => this.scheduleRetry());
    }, this.retryMs);
    this.retry.unref?.();
    this.retryMs = Math.min(this.retryMs * 2, LONGEST_RETRY_MS);
  }

  private async run<T>(work: () => T | Promise<T>, long = false): Promise<T> {
    const { persistence } = this;
    if (!persistence) throw new Error("A record unit needs persistence.");
    const { result, notice } = await this.exclusive(async () => {
      await this.prepare();
      try {
        return await this.commit(persistence, work, long);
      } catch (error) {
        if (!(error instanceof RecordsChangedError)) throw error;
        // Another process was faster: once more on its data, while it cannot write.
        return persistence.exclusively(async () => {
          await this.reload();
          if (this.stale) throw error;
          return this.commit(persistence, work, long);
        });
      }
    });
    if (notice) await this.deliver(notice.entry.id, notice.observer);
    return result;
  }

  private async commit<T>(
    persistence: StorePersistence,
    work: () => T | Promise<T>,
    long: boolean,
  ): Promise<{ result: T; notice: Notice | undefined }> {
    const before = { ...this.committed };
    const unit: RecordUnit = { state: { ...before }, open: true, long };
    let result: T;
    try {
      result = await persistence.units.run(unit, async () => work());
    } finally {
      // A stray continuation must not write into a finished unit.
      unit.open = false;
    }
    const { notice } = unit;
    const state = released(unit.state);
    if (notice) state.events = new Map(state.events).set(notice.entry.id, notice.entry);
    try {
      await persistence.commit(before, state);
    } catch (error) {
      if (error instanceof RecordsChangedError) this.stale = true;
      else if (persistence.outdated(error)) await this.reload();
      throw error;
    }
    if (notice) this.delivering.add(notice.entry.id);
    if (notice && !notice.entry.submitted) await this.submit(before, state, notice);
    else this.committed = state;
    return { result, notice };
  }

  /** The fail-closed step of a stored commit: publishes it, or undoes it and throws. */
  private async submit(
    before: RecordState,
    after: RecordState,
    { observer, entry }: Notice,
  ): Promise<void> {
    const { persistence } = this;
    if (!persistence) return;
    try {
      await persistence.detached(async () => observer.submit?.(entry.writes, movesOf(entry)));
      const events = new Map(after.events).set(entry.id, { ...entry, submitted: true });
      this.committed = { ...after, events };
      return;
    } catch (refusal) {
      const next = undone(before, after);
      try {
        await persistence.commit(after, next);
        this.committed = next;
      } catch (error) {
        console.error("A refused record write was not undone", error);
        if (persistence.outdated(error)) await this.reload();
        else this.committed = after;
        const left = this.committed.events.get(entry.id);
        if (!this.stale && !left) {
          // Another process has submitted and finished these writes; otherwise the undo arrived.
          if (error instanceof RecordsChangedError) return;
          this.delivering.delete(entry.id);
          throw refusal;
        }
        if (!this.stale && left?.submitted) return;
        // Still stored and locked; the retry submits it instead of leaving it without a request.
        this.delivering.delete(entry.id);
        this.scheduleRetry();
        throw new RecordLockedForApprovalError(
          errorText(
            "approvalSubmitPending",
            "The change is saved but stays locked until its approval request can be submitted.",
          ),
        );
      }
      this.delivering.delete(entry.id);
      throw refusal;
    }
  }

  /**
   * Tells the observers about a visible commit, then forgets the entry. Never throws. The caller
   * has put the id in `delivering`.
   */
  private async deliver(id: string, observer: RecordWriteObserver): Promise<void> {
    const { persistence } = this;
    const entry = this.committed.events.get(id);
    try {
      if (!persistence || !entry?.submitted) return;
      let failed = false;
      const attempt = async (work: () => Promise<void> | undefined) => {
        try {
          await persistence.detached(async () => work());
        } catch (error) {
          failed = true;
          console.error("Record write observer failed", error);
        }
      };
      for (const write of entry.writes) await attempt(() => observer.afterWrite(write));
      for (const deletion of entry.deletions) await attempt(() => observer.afterDelete?.(deletion));
      const attempts = entry.attempts + 1;
      await this.run(() => {
        const events = new Map(this.events);
        if (!events.delete(id)) return;
        if (failed && attempts < DELIVERY_ATTEMPTS) events.set(id, { ...entry, attempts });
        this.events = events;
      });
      if (failed) this.scheduleRetry();
      else this.retryMs = RETRY_MS;
    } catch (error) {
      console.error("Record write delivery was not completed", error);
      this.scheduleRetry();
    } finally {
      this.delivering.delete(id);
    }
  }
}
