import type { ActionItem } from "../automation/model";
import type { RecordData, RecordInput } from "./contract";

/** A user write on one record. */
export interface RecordWriteEvent {
  /**
   * Identifies this write across deliveries (ADR 0020 §7). After a crash the same event arrives
   * again, so whatever an observer stores for it must be derived from or checked by this id.
   */
  eventId?: string;
  occurredAt?: string;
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

/** An update that is about to be made. */
export interface PlannedChange {
  module: string;
  ids: readonly string[];
  input: RecordInput;
  rights: WriterRights;
}

export type WriteOrigin = Readonly<Record<string, string | readonly string[]>>;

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
   * Refuses an update that would make the observer do to other records what the writer may not do
   * to them. Runs before the write.
   */
  assertChange?(change: PlannedChange): Promise<void>;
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
    async assertChange(change) {
      for (const o of active) await o.assertChange?.(change);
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
