import type { AsyncLocalStorage } from "node:async_hooks";
import type { OrgTransaction } from "@crm/db/tenancy";
import {
  type ActivityTouch,
  isLaterActivity,
  LAST_ACTIVITY_TIME,
} from "../../activity-automation/record-activity";
import type { BlueprintMembership, StoredBlueprint } from "../../blueprints/model";
import type { InMemorySchemaCoordinator } from "../../customization/coordinator";
import type { FieldRename } from "../../customization/field-rename";
import type { GlobalSet } from "../../customization/global-sets";
import type { StoredCustomization } from "../../customization/memory";
import { errorText, RecordLockedForApprovalError, RecordsChangedError } from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import type { AbmSegment, AbmSettings } from "../abm";
import type { BookingPreferences } from "../booking";
import type { ModuleRecordReference } from "../contract";
import type { CpqRule } from "../cpq/model";
import type { StoredCurrency } from "../currencies";
import type { DealTeamSettings, PreferredMember } from "../deal-team";
import type { RecordHistoryEvent } from "../history";
import type { LockState } from "../locking";
import type { MadeModule } from "../made-modules";
import type { RecordShare } from "../record-shares";
import type { ScoringRule } from "../scoring";
import type { Segmentation } from "../segmentation";
import type { TaxDefinition } from "../tax";
import type { Territory, TerritoryRun, TerritorySettings } from "../territories";
import type { AssignmentThreshold } from "../thresholds";
import {
  earlierAsk,
  type RecordMoves,
  type RecordSet,
  type RecordWriteEvent,
  type RecordWriteObserver,
  type WriteOrigin,
} from "../write-observer";
import type { CustomView } from "./custom-views";
import type { fixtureHistoryReader } from "./history-read";
import type { FixtureModuleStore } from "./hooks";
import type { ModuleKanbanState } from "./kanban-views";
import type { RecordLinks } from "./links";
import type { DeletionManifest } from "./recycle-bin";
import type { Tallies } from "./thresholds";
import { trackedCopy, VersionedMap } from "./versioned-map";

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
  /** When the commit was made, by the clock of the database; null when nobody knows. */
  storedAt?: string | null;
}

/** Everything a write may change. Commits replace these collections, never edit them in place. */
export interface RecordState extends LockState {
  modules: Map<string, FixtureModuleStore>;
  /** What single records are shared with, by `shareKey`; also of records in the recycle bin. */
  recordShares: ReadonlyMap<string, RecordShare>;
  history: Map<string, RecordHistoryEvent>;
  sequence: number;
  deletions: Map<string, DeletionManifest>;
  kanban: Map<string, ModuleKanbanState>;
  /** Fields, layouts, labels and conversion mapping of the organization, by module. */
  customization: ReadonlyMap<string, StoredCustomization>;
  /** The global sets the organization made or changed, by id. */
  globalSets: ReadonlyMap<string, GlobalSet>;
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
  /** Account-based marketing under the key `settings`; no entry means it was never set up. */
  abm: ReadonlyMap<string, AbmSettings>;
  abmSegments: ReadonlyMap<string, AbmSegment>;
  territories: ReadonlyMap<string, Territory>;
  /** Under the key `settings`; no entry means that territories were never used. */
  territorySettings: ReadonlyMap<string, TerritorySettings>;
  /** The last run of the territory rules over stored records, under the key `run`. */
  territoryRun: ReadonlyMap<string, TerritoryRun>;
  /** Under the key `settings`; no entry means that team selling was never used. */
  dealTeamSettings: ReadonlyMap<string, DealTeamSettings>;
  /** The team somebody adds to their deals at once, by the person. */
  preferredTeams: ReadonlyMap<string, readonly PreferredMember[]>;
  /** When somebody left the organization; places in teams from before give no access. */
  dealTeamsLeft: ReadonlyMap<string, string>;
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

/** Writes to other tables of the organization that belong to one commit. */
export type CommitWork = (tx: OrgTransaction) => Promise<void>;

export interface RecordUnit {
  state: RecordState;
  open: boolean;
  /** Runs many writes, so their copies of the collections are versions of one map. */
  long?: boolean;
  notice?: Notice;
  activityTouches?: Map<string, ActivityTouch>;
  /** Runs inside the transaction that stores the unit; a failure stores nothing of either. */
  also?: CommitWork;
  /** Takes `also` back, in the transaction that undoes the unit. */
  alsoUndone?: CommitWork;
  /** Set for a reader: it keeps `state` until this process commits, or (`always`) to its end. */
  reads?: number | "always";
}

const activityKey = ({ module, id }: ModuleRecordReference) => `${module}:${id}`;

/** Keeps only the latest write to each active parent, outside the record edit lifecycle. */
function applyActivityTouches(state: RecordState, touches: Iterable<ActivityTouch>): void {
  const modules = new Map(state.modules);
  for (const { module, id, time } of touches) {
    const store = modules.get(module);
    const parent = store?.records.get(id);
    if (!store || !parent || !isLaterActivity(time, parent.fields[LAST_ACTIVITY_TIME])) continue;
    const records =
      store !== state.modules.get(module)
        ? store.records
        : store.records instanceof VersionedMap
          ? store.records.fork()
          : trackedCopy(store.records);
    records.set(id, { ...parent, fields: { ...parent.fields, [LAST_ACTIVITY_TIME]: time } });
    if (records !== store.records) modules.set(module, { ...store, records });
  }
  state.modules = modules;
}

/** A state and the revision of the database it stands for. */
export interface LoadedState {
  state: RecordState;
  revision: number;
}

/** The state of a finished unit with plain maps, which the rest of the application works with. */
function released(state: RecordState): RecordState {
  const plain = <K, V>(map: Map<K, V>) => (map instanceof VersionedMap ? map.release() : map);
  let { modules } = state;
  for (const [name, store] of state.modules) {
    const { records, deletedRecords, deletedTagLinks, tagLinks } = store;
    const maps = [records, deletedRecords, deletedTagLinks, tagLinks];
    if (!maps.some((map) => map instanceof VersionedMap)) continue;
    if (modules === state.modules) modules = new Map(modules);
    modules.set(name, {
      ...store,
      records: plain(records),
      ...(deletedRecords && { deletedRecords: plain(deletedRecords) }),
      ...(deletedTagLinks && { deletedTagLinks: plain(deletedTagLinks) }),
      ...(tagLinks && { tagLinks: plain(tagLinks) }),
    });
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
  /** Stores a change made on `revision`; resolves with the new one, once it is durable. */
  commit(
    before: RecordState,
    after: RecordState,
    revision: number,
    also?: CommitWork,
    /** Told when the commit was made, by the clock of the database. */
    onStored?: (at: string | null) => void,
  ): Promise<number>;
  /** Rewrites or checks name bindings in tables outside the record state, in its commit. */
  renameField(tx: OrgTransaction, rename: FieldRename): Promise<void>;
  /** Runs `work` while no other process can commit; only from the store's own write queue. */
  exclusively<T>(work: () => Promise<T>): Promise<T>;
  /** Whether memory can no longer be trusted to match the database after this failure. */
  outdated(error: unknown): boolean;
  /** The stored revision, and whether this process wrote it. */
  head(): Promise<{ revision: number; own: boolean }>;
  /** The stored state now: only what changed since `known` where the database can tell. */
  load(known: LoadedState): Promise<LoadedState>;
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
/** Another process delivers its own writes; after this long it is taken for dead. */
const FOREIGN_GRACE_MS = 60_000;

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
 *
 * Commits of other processes come in through `freshen`, which every reader calls before it starts.
 * It never waits for the write queue: a write may itself wait for something a reader holds.
 */
export class FixtureStore {
  schema?: InMemorySchemaCoordinator;
  memberIds = new Set<string>();
  deduplicating = new Set<string>();
  cursors: Parameters<typeof fixtureHistoryReader>[6] = new Map();
  private committed: RecordState;
  /** What the database held when `committed` was the stored state. */
  private revision: number;
  /** The last revision this process stored or loaded; the next write builds on it. */
  private fence: number;
  /** A newer state that readers loaded while a write was running; the write must not see it. */
  private ahead: LoadedState | undefined;
  /** Set when a write failed because `committed` is out of date, or its outcome is unknown. */
  private behind = false;
  private writing = false;
  private storing = false;
  /** Counts the commits of this process: they end what a reader keeps. */
  private commits = 0;
  private checking: Promise<void> | undefined;
  private nextCheck: Promise<void> | undefined;
  /** Writes of this process that are not delivered yet, and when foreign ones were first seen. */
  private own = new Set<string>();
  private foreign = new Map<string, number>();
  private foreignCheck: ReturnType<typeof setTimeout> | undefined;
  private tail: Promise<unknown> = Promise.resolve();
  /** Writes whose turn has not come yet. */
  private queued = 0;
  private delivering = new Set<string>();
  private retry: ReturnType<typeof setTimeout> | undefined;
  private retryMs = RETRY_MS;
  private readonly units: AsyncLocalStorage<RecordUnit> | undefined;
  /** Units of plain memory that run or wait; every other write waits for them. */
  private memoryUnitsOpen = 0;

  constructor(
    state: RecordState,
    readonly persistence?: StorePersistence,
    revision = 0,
  ) {
    this.committed = state;
    this.revision = revision;
    this.fence = revision;
    this.units = persistence ? persistence.units : memoryUnits();
  }

  private unit(): RecordUnit | undefined {
    const unit = this.units?.getStore();
    return unit?.open ? unit : undefined;
  }
  private get current(): RecordState {
    const unit = this.units?.getStore();
    if (unit && (unit.open || unit.reads === "always" || unit.reads === this.commits))
      return unit.state;
    return this.latest.state;
  }
  private get latest(): LoadedState {
    return this.ahead ?? { state: this.committed, revision: this.revision };
  }

  /** Whether the caller runs inside a write unit, which keeps the state it started on. */
  get inUnit(): boolean {
    return this.unit() !== undefined;
  }

  /** Whether the caller reads one state to its end, so that it may let others work in between. */
  get steady(): boolean {
    const unit = this.persistence && this.units?.getStore();
    return unit !== undefined && !unit.open && unit.reads === "always";
  }

  /** What a reader keeps while it runs; a commit of this process ends it, a refresh does not. */
  reader(): RecordUnit {
    return { state: this.latest.state, open: false, reads: this.commits };
  }

  /** The same for one long read, which not even a commit of this process ends. */
  longReader(reader: RecordUnit): RecordUnit {
    const { state } = reader.reads === this.commits ? reader : this.latest;
    return { state, open: false, reads: "always" };
  }

  /** Runs `work` on the reader's state; inside a write unit on that unit's. */
  reading<T>(reader: RecordUnit, work: () => T): T {
    if (!this.persistence || this.inUnit) return work();
    return this.persistence.units.run(reader, work);
  }

  /**
   * Resolves once every commit that was stored before this call is visible here. Callers share one
   * question to the database, but never one that was already on its way when they came.
   */
  freshen(): Promise<void> {
    if (!this.persistence || this.inUnit) return Promise.resolve();
    if (!this.checking) {
      this.checking = this.check().finally(() => {
        this.checking = undefined;
      });
      return this.checking;
    }
    this.nextCheck ??= this.checking
      .catch(() => undefined)
      .then(() => {
        this.nextCheck = undefined;
        return this.freshen();
      });
    return this.nextCheck;
  }

  private async check(): Promise<void> {
    const { persistence } = this;
    if (!persistence) return;
    const { revision, own } = await persistence.head();
    if (revision <= Math.max(this.fence, this.latest.revision)) return;
    // Our own commit whose answer is still on its way: visible when the write is done.
    if (this.storing && own && revision === this.fence + 1) return;
    const known = this.latest;
    const loaded = await persistence.load(known);
    if (loaded.revision <= Math.max(this.fence, this.latest.revision)) return;
    if (this.writing) {
      this.noteForeign(known.state, loaded.state);
      this.ahead = loaded;
    } else {
      const unknownOutcome = this.behind;
      this.adopt(loaded);
      if (unknownOutcome) this.refresh().catch(() => this.scheduleRetry());
    }
  }

  /** Makes a loaded state the one that writes build on. */
  private adopt({ state, revision }: LoadedState): void {
    this.noteForeign(this.committed, state);
    // That a write was submitted is only known here until its observers are done.
    let events: RecordState["events"] | undefined;
    for (const [id, entry] of state.events)
      if (!entry.submitted && this.committed.events.get(id)?.submitted) {
        events ??= new Map(state.events);
        events.set(id, { ...entry, submitted: true });
      }
    this.committed = events ? { ...state, events } : state;
    this.revision = revision;
    this.fence = revision;
    this.behind = false;
    if (this.ahead && this.ahead.revision <= revision) this.ahead = undefined;
  }

  /** Remembers since when writes of other processes wait for their observers. */
  private noteForeign(known: RecordState, loaded: RecordState): void {
    for (const id of this.foreign.keys()) if (!loaded.events.has(id)) this.foreign.delete(id);
    for (const id of loaded.events.keys())
      if (!known.events.has(id) && !this.own.has(id) && !this.foreign.has(id))
        this.foreign.set(id, Date.now());
    if (this.foreign.size) this.watchForeign();
  }

  private watchForeign(): void {
    if (this.foreignCheck) return;
    this.foreignCheck = setTimeout(() => {
      this.foreignCheck = undefined;
      this.refresh().catch(() => this.scheduleRetry());
    }, FOREIGN_GRACE_MS);
    this.foreignCheck.unref?.();
  }

  /** Shows a stored write of this process. */
  private publish(state: RecordState): void {
    this.committed = state;
    this.revision = this.fence;
    this.commits++;
    if (this.ahead && this.ahead.revision <= this.revision) this.ahead = undefined;
  }

  private async store(
    before: RecordState,
    after: RecordState,
    also?: CommitWork,
    onStored?: (at: string | null) => void,
  ): Promise<void> {
    if (!this.persistence) return;
    this.storing = true;
    try {
      this.fence = await this.persistence.commit(before, after, this.fence, also, onStored);
    } finally {
      this.storing = false;
    }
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
  get globalSets() {
    return this.current.globalSets;
  }
  set globalSets(value) {
    this.current.globalSets = value;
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
  get recordShares() {
    return this.current.recordShares;
  }
  set recordShares(value) {
    this.current.recordShares = value;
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
  get abm() {
    return this.current.abm;
  }
  set abm(value) {
    this.current.abm = value;
  }
  get abmSegments() {
    return this.current.abmSegments;
  }
  set abmSegments(value) {
    this.current.abmSegments = value;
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
  get dealTeamSettings() {
    return this.current.dealTeamSettings;
  }
  set dealTeamSettings(value) {
    this.current.dealTeamSettings = value;
  }
  get preferredTeams() {
    return this.current.preferredTeams;
  }
  set preferredTeams(value) {
    this.current.preferredTeams = value;
  }
  get dealTeamsLeft() {
    return this.current.dealTeamsLeft;
  }
  set dealTeamsLeft(value) {
    this.current.dealTeamsLeft = value;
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

  /**
   * Adds writes to other tables to the running unit: they are stored with it or not at all. Only
   * for the unit's own work, in the order in which they were added.
   */
  alsoInCommit(work: CommitWork, undo?: CommitWork): void {
    const unit = this.unit();
    if (!unit || !this.persistence)
      throw new Error("Only a unit of a stored organization takes other writes along.");
    const before = unit.also;
    unit.also = before
      ? async (tx) => {
          await before(tx);
          await work(tx);
        }
      : work;
    const later = unit.alsoUndone;
    if (undo)
      unit.alsoUndone = later
        ? async (tx) => {
            await undo(tx);
            await later(tx);
          }
        : undo;
  }

  /** Forgets what a write that was only tried has added; returned before the trial. */
  trial(): () => void {
    const unit = this.unit();
    const { also, alsoUndone } = unit ?? {};
    return () => {
      if (unit) Object.assign(unit, { also, alsoUndone });
    };
  }

  /** Source values replace earlier activity touches in the same import unit. */
  preferSourceActivity(record: ModuleRecordReference): void {
    this.unit()?.activityTouches?.delete(activityKey(record));
  }

  touchActivityParents(touches: readonly ActivityTouch[]): void {
    if (!touches.length) return;
    const unit = this.unit();
    const pending = unit?.activityTouches ?? new Map<string, ActivityTouch>();
    if (unit) unit.activityTouches = pending;
    for (const touch of touches) {
      const key = activityKey(touch);
      if (isLaterActivity(touch.time, pending.get(key)?.time)) pending.set(key, touch);
    }
    if (!unit) applyActivityTouches(this.current, pending.values());
  }

  /** Whether other writes wait for the one that runs now. */
  get othersWait(): boolean {
    return this.queued > 0;
  }

  /** Whether a unit of many writes is running for the caller. */
  get inLongUnit(): boolean {
    return this.unit()?.long === true;
  }
  /** A copy of a collection for one write; within a long unit it costs what the write changes. */
  fork<K, V>(map: Map<K, V>): Map<K, V> {
    if (map instanceof VersionedMap) return map.fork();
    return this.inLongUnit ? VersionedMap.from(map) : trackedCopy(map);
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
        if (unit.activityTouches?.size)
          applyActivityTouches(unit.state, unit.activityTouches.values());
        this.committed = released(unit.state);
        return result;
      } finally {
        unit.open = false;
        this.memoryUnitsOpen--;
      }
    });
  }

  /** Catches up after a failed write and finishes what a crash or an outage left open. */
  refresh(): Promise<void> {
    return this.exclusive(() => this.prepare());
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    this.queued++;
    const result = this.tail.then(async () => {
      this.queued--;
      this.writing = true;
      try {
        return await work();
      } finally {
        this.writing = false;
        const { ahead } = this;
        this.ahead = undefined;
        if (ahead && ahead.revision > this.fence) this.adopt(ahead);
      }
    });
    this.tail = result.catch(() => undefined);
    return result;
  }

  private async prepare(): Promise<void> {
    const { persistence } = this;
    if (!persistence) return;
    const waits = (id: string) =>
      Date.now() - (this.foreign.get(id) ?? Number.NEGATIVE_INFINITY) < FOREIGN_GRACE_MS;
    // Before another process's writes are taken over: it may have finished them long ago.
    const overdue = [...this.foreign.keys()].some((id) => !waits(id));
    if (this.behind || overdue) this.adopt(await persistence.load(this.latest));
    for (const entry of [...this.committed.events.values()]) {
      if (this.delivering.has(entry.id)) continue;
      if (waits(entry.id)) {
        this.watchForeign();
        continue;
      }
      this.foreign.delete(entry.id);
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
          await this.store(this.committed, next);
          this.publish(next);
        } catch (error) {
          // Another process may just be finishing the same writes; that is not worth a log line.
          if (!(error instanceof RecordsChangedError))
            console.error("Stored record writes are still waiting for approval", error);
          this.scheduleRetry();
          if (!persistence.outdated(error)) continue;
          this.behind = true;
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
    this.behind = true;
    await this.prepare().catch((error) => console.error("Record state was not reloaded", error));
    // The write may be in what was loaded, so nobody keeps the state from before it.
    this.commits++;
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
          if (this.behind) throw error;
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
    if (unit.activityTouches?.size) applyActivityTouches(unit.state, unit.activityTouches.values());
    const state = released(unit.state);
    if (notice) {
      if (!this.behind)
        for (const id of this.own)
          if (!this.delivering.has(id) && !before.events.has(id)) this.own.delete(id);
      state.events = new Map(state.events).set(notice.entry.id, notice.entry);
      this.own.add(notice.entry.id);
    }
    try {
      let storedAt: string | null = null;
      const heard = notice && ((at: string | null) => (storedAt = at));
      await this.store(before, state, unit.also, heard);
      if (notice) {
        notice.entry = { ...notice.entry, storedAt };
        state.events = new Map(state.events).set(notice.entry.id, notice.entry);
      }
    } catch (error) {
      if (error instanceof RecordsChangedError) this.behind = true;
      else if (persistence.outdated(error)) await this.reload();
      throw error;
    }
    if (notice) this.delivering.add(notice.entry.id);
    if (notice && !notice.entry.submitted)
      await this.submit(before, state, notice, unit.alsoUndone);
    else this.publish(state);
    return { result, notice };
  }

  /** The fail-closed step of a stored commit: publishes it, or undoes it and throws. */
  private async submit(
    before: RecordState,
    after: RecordState,
    { observer, entry }: Notice,
    undo: CommitWork | undefined,
  ): Promise<void> {
    const { persistence } = this;
    if (!persistence) return;
    try {
      await persistence.detached(async () => observer.submit?.(entry.writes, movesOf(entry)));
      const events = new Map(after.events).set(entry.id, { ...entry, submitted: true });
      this.publish({ ...after, events });
      return;
    } catch (refusal) {
      const next = undone(before, after);
      try {
        await this.store(after, next, undo);
        this.publish(next);
      } catch (error) {
        console.error("A refused record write was not undone", error);
        if (persistence.outdated(error)) await this.reload();
        else this.publish(after);
        const left = this.committed.events.get(entry.id);
        if (!this.behind && !left) {
          // Another process has submitted and finished these writes; otherwise the undo arrived.
          if (error instanceof RecordsChangedError) return;
          this.delivering.delete(entry.id);
          throw refusal;
        }
        if (!this.behind && left?.submitted) return;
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
      // What an automation did was asked for when the automation was.
      const askedAt = earlierAsk(entry.storedAt ?? null, entry.origin?.askedAt);
      for (const write of entry.writes)
        await attempt(() => observer.afterWrite({ ...write, askedAt }));
      for (const deletion of entry.deletions)
        await attempt(() => observer.afterDelete?.({ ...deletion, askedAt }));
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
      this.own.delete(id);
    }
  }
}
