import type { AsyncLocalStorage } from "node:async_hooks";
import type { InMemorySchemaCoordinator } from "../../customization/coordinator";
import type { RecordHistoryEvent } from "../history";
import type { fixtureHistoryReader } from "./history-read";
import type { FixtureModuleStore } from "./hooks";
import type { ModuleKanbanState } from "./kanban-views";
import type { DeletionManifest } from "./recycle-bin";

/** Everything a write may change. Commits replace these collections, never edit them in place. */
export interface RecordState {
  modules: Map<string, FixtureModuleStore>;
  history: Map<string, RecordHistoryEvent>;
  sequence: number;
  deletions: Map<string, DeletionManifest>;
  kanban: Map<string, ModuleKanbanState>;
}

export interface RecordUnit {
  state: RecordState;
  open: boolean;
  deferred: (() => Promise<void>)[];
}

/** Durable side of one organization's store (ADR 0020); absent in the pure in-memory adapter. */
export interface StorePersistence {
  units: AsyncLocalStorage<RecordUnit>;
  /** Resolves only after the change is durable. */
  commit(before: RecordState, after: RecordState): Promise<void>;
  /** Whether memory can no longer be trusted to match the database after this failure. */
  outdated(error: unknown): boolean;
  reload(): Promise<RecordState>;
}

export interface CompletedUnit<T> {
  result: T;
  before: RecordState;
  after: RecordState;
  /** Work that had to wait for the commit (write observers). */
  deferred: readonly (() => Promise<void>)[];
}

/**
 * One organization's record state. Without persistence a write runs synchronously on the state.
 * With it, writes queue up one at a time: each works on its own copy, is stored, and only then
 * becomes visible, so a failed store leaves nothing to undo and readers never see it.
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

  constructor(
    state: RecordState,
    readonly persistence?: StorePersistence,
  ) {
    this.committed = state;
  }

  private unit(): RecordUnit | undefined {
    const unit = this.persistence?.units.getStore();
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

  /** Runs one synchronous write; with persistence the promise resolves after the commit. */
  transact<T>(work: () => T): T | Promise<T> {
    if (!this.persistence || this.unit()) return work();
    return this.run(work).then((unit) => unit.result);
  }

  /** Runs several writes as one commit. Undefined inside another unit and without persistence. */
  startUnit<T>(work: () => Promise<T>): Promise<CompletedUnit<T>> | undefined {
    if (!this.persistence || this.unit()) return undefined;
    return this.run(work);
  }

  /** Inside a unit: postpones `work` until the commit and returns true. */
  defer(work: () => Promise<void>): boolean {
    const unit = this.unit();
    unit?.deferred.push(work);
    return unit !== undefined;
  }

  /** Loads the stored state again, after every queued write. */
  refresh(): Promise<void> {
    return this.exclusive(async () => {
      if (this.stale) await this.reload();
    });
  }

  private async reload(): Promise<void> {
    if (!this.persistence) return;
    this.committed = await this.persistence.reload();
    this.stale = false;
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = this.tail.then(work);
    this.tail = result.catch(() => undefined);
    return result;
  }

  private run<T>(work: () => T | Promise<T>): Promise<CompletedUnit<T>> {
    const { persistence } = this;
    if (!persistence) throw new Error("A record unit needs persistence.");
    return this.exclusive(async () => {
      if (this.stale) await this.reload();
      const before = { ...this.committed };
      const unit: RecordUnit = { state: { ...before }, open: true, deferred: [] };
      let result: T;
      try {
        result = await persistence.units.run(unit, async () => work());
      } finally {
        // A stray continuation must not write into a finished unit.
        unit.open = false;
      }
      try {
        await persistence.commit(before, unit.state);
      } catch (error) {
        if (persistence.outdated(error)) {
          this.stale = true;
          await this.reload().catch(() => undefined);
        }
        throw error;
      }
      this.committed = unit.state;
      return { result, before, after: { ...unit.state }, deferred: unit.deferred };
    });
  }
}
