import type { OrgTransaction } from "@crm/db/tenancy";
import type { ActionItem } from "../automation/model";
import type { RecordData } from "./contract";

/** A user write on one record. */
export interface RecordWriteEvent {
  /**
   * Identifies this write across deliveries (ADR 0020 §7). After a crash the same event arrives
   * again, so whatever an observer stores for it must be derived from or checked by this id.
   */
  eventId?: string;
  occurredAt?: string;
  /**
   * The moment that counts as the request for whatever follows from the write, by the clock of the
   * database: when it was stored or, for the write of an automation, when that was asked for. Null
   * when nobody knows any more; absent in plain memory, where the observer hears of it at once.
   */
  askedAt?: string | null;
  conversion?: readonly { module: string; id: string }[];
  module: string;
  kind: "create" | "edit";
  record: RecordData;
  previous: RecordData | undefined;
  /** The record's display name at write time. */
  label: string;
  /** The blueprint transition this write is, with the work that follows it. */
  transition?: {
    blueprintId: string;
    blueprintName: string;
    name: string;
    actions: readonly ActionItem[];
  };
  /** The duplicates this write took into the record; they are deleted in the same commit. */
  merged?: readonly string[];
  /** An import with source times or a quote's invoice: only `complete` observers hear of it. */
  quiet?: true;
}

/** Records of one module that left or came back in one commit. */
export interface RecordSet {
  module: string;
  ids: readonly string[];
  /** For `complete` observers: identifies the delete, and the records as they last were. */
  eventId?: string;
  records?: readonly RecordData[];
  /** As in `RecordWriteEvent`. */
  askedAt?: string | null;
}

/** What one commit moved into the recycle bin, and out of it. */
export interface RecordMoves {
  deleted: readonly RecordSet[];
  restored: readonly RecordSet[];
}

/** What the writer may do beyond the write itself; each refuses with the error of doing it. */
export interface WriterRights {
  /** Every check of deleting these records, one after another, without deleting them. */
  assertDeletable(module: string, ids: readonly string[]): Promise<void>;
  assertCreatable(module: string): Promise<void>;
}

/** What else belongs to a write: done with it, with the writer's rights, or neither is done. */
export interface WriteCompanion {
  /** Records that go with the write. The writer's right to delete them has been checked. */
  remove: readonly { module: string; ids: readonly string[] }[];
  /** What is stored with the records, worked out from the records as they were written. */
  store?: (written: readonly WrittenRecord[]) => StoredCompanion;
}
export interface StoredCompanion {
  /** Runs in the transaction that stores the records; both are stored or neither is. */
  alongside(tx: OrgTransaction): Promise<void>;
  /** Takes it back, with the records of a write that is refused after it was stored. */
  undo(tx: OrgTransaction): Promise<void>;
  /** The same in a transaction of its own, where records are only kept in memory. */
  alone(undo?: boolean): Promise<void>;
}

export type WrittenRecord = Pick<RecordWriteEvent, "module" | "kind" | "record" | "previous">;

export type WriteOrigin = Readonly<Record<string, string | readonly string[]>>;

/** The earlier of two moments; null when one of them is unknown. `origin` may say nothing. */
export function earlierAsk(
  at: string | null,
  origin: string | readonly string[] | undefined,
): string | null {
  if (origin === undefined || at === null) return at;
  const known = typeof origin === "string" ? Date.parse(origin) : Number.NaN;
  if (Number.isNaN(known)) return null;
  // Of two in one millisecond the origin was first.
  return known <= Date.parse(at) ? (origin as string) : at;
}

/**
 * Cross-module hook on the record write path (ADR 0018 §5). One generic observer
 * serves every module; it is not a per-module hook.
 */
export interface RecordWriteObserver {
  /** Also hears `quiet` writes and gets the content of deleted records. */
  complete?: true;
  /**
   * Plain data stored with the commit. After a restart the application builds the observer of the
   * writing service again from it; absent for the ordinary observer of a member's write.
   */
  origin?: WriteOrigin;
  /** Refuses a write that the record's lock forbids. Runs before the write. */
  assertEditable(input: {
    module: string;
    ids: readonly string[];
    operation: "update" | "delete";
    fields?: readonly string[];
  }): Promise<void>;
  /**
   * Whether a write of any kind reaches further than its record. Asked once for every written
   * record, so it only looks at the event.
   */
  reaches?(event: WrittenRecord): boolean;
  /**
   * What goes with the writes that `reaches` named. Refuses when the writer may not do it. No
   * other write gets between this, the writes and what goes with them.
   */
  companion?(events: readonly WrittenRecord[], rights: WriterRights): Promise<WriteCompanion>;
  /**
   * Work that is a condition of the write (the approval request). Receives all writes, deletes
   * and restores of one commit, in the order of the commits, stores all of its work or none, and must not use the record service: the
   * organization's other writes wait for it and readers do not see the records yet. When it
   * throws, the writes are undone and the caller gets the error (fail closed). At most one of
   * the combined observers may have it.
   */
  submit?(events: readonly RecordWriteEvent[], moves: RecordMoves): Promise<void>;
  /** Runs after the write is visible. A failure is logged and never refuses the write. */
  afterWrite(event: RecordWriteEvent): Promise<void>;
  /**
   * Runs after records are deleted, including the activities a parent delete removes and the
   * duplicates a merge removes. A failure is logged and never refuses the delete.
   */
  afterDelete?(event: RecordSet): Promise<void>;
}

export function combineWriteObservers(
  ...observers: readonly (RecordWriteObserver | undefined)[]
): RecordWriteObserver {
  const active = observers.filter((o): o is RecordWriteObserver => Boolean(o));
  const [submitter, ...others] = active.filter((o) => o.submit);
  if (others.length) throw new Error("Only one write observer can be a condition of the write.");
  const origin = active.find((o) => o.origin)?.origin;
  /** One failing observer does not keep the others from hearing; the delivery is repeated. */
  const all = async (work: (o: RecordWriteObserver) => Promise<void> | undefined) => {
    const failures: unknown[] = [];
    for (const o of active)
      try {
        await work(o);
      } catch (error) {
        failures.push(error);
      }
    if (failures.length > 1) throw new AggregateError(failures, "Several write observers failed.");
    if (failures.length) throw failures[0];
  };
  return {
    ...(active.some((o) => o.complete) ? { complete: true as const } : {}),
    ...(origin ? { origin } : {}),
    ...(submitter
      ? {
          submit: async (events, moves) => {
            const heard = submitter.complete ? events : events.filter((event) => !event.quiet);
            if (heard.length + moves.deleted.length + moves.restored.length)
              await submitter.submit?.(heard, moves);
          },
        }
      : {}),
    async assertEditable(input) {
      for (const o of active) {
        await o.assertEditable(input);
      }
    },
    reaches: (event) => active.some((o) => o.reaches?.(event)),
    async companion(events, rights) {
      const remove: WriteCompanion["remove"][number][] = [];
      const stores: { of: RecordWriteObserver; store: NonNullable<WriteCompanion["store"]> }[] = [];
      for (const o of active) {
        const own = events.filter((event) => o.reaches?.(event));
        const found = own.length ? await o.companion?.(own, rights) : undefined;
        if (!found) continue;
        remove.push(...found.remove);
        if (found.store) stores.push({ of: o, store: found.store });
      }
      return {
        remove,
        store(written) {
          const parts = stores.map(({ of, store }) =>
            store(written.filter((event) => of.reaches?.(event))),
          );
          return {
            async alongside(tx) {
              for (const part of parts) await part.alongside(tx);
            },
            async undo(tx) {
              for (const part of [...parts].reverse()) await part.undo(tx);
            },
            async alone(undo) {
              for (const part of undo ? [...parts].reverse() : parts) await part.alone(undo);
            },
          };
        },
      };
    },
    afterWrite: (event) =>
      all((o) => (event.quiet && !o.complete ? undefined : o.afterWrite(event))),
    afterDelete: (event) => all((o) => o.afterDelete?.(event)),
  };
}

/**
 * The error of an observer whose work is a condition of the write: the record service does not
 * keep a record the observer never saw.
 */
export class WriteObserverFailure extends Error {
  override name = "WriteObserverFailure";

  constructor(message: string, cause?: unknown) {
    super(message, { cause });
  }
}
