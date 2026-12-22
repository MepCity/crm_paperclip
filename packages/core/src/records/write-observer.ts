import type { RecordData } from "./contract";

/** A user write on one record. */
export interface RecordWriteEvent {
  /**
   * Identifies this write across deliveries (ADR 0020 §7). After a crash the same event arrives
   * again, so whatever an observer stores for it must be derived from or checked by this id.
   */
  eventId?: string;
  module: string;
  kind: "create" | "edit";
  record: RecordData;
  previous: RecordData | undefined;
  /** The record's display name at write time. */
  label: string;
}

/** Records of one module that left or came back in one commit. */
export interface RecordSet {
  module: string;
  ids: readonly string[];
}

/** What one commit moved into the recycle bin, and out of it. */
export interface RecordMoves {
  deleted: readonly RecordSet[];
  restored: readonly RecordSet[];
}

/**
 * Cross-module hook on the record write path (ADR 0018 §5). One generic observer
 * serves every module; it is not a per-module hook.
 */
export interface RecordWriteObserver {
  /** Refuses a write that the record's lock forbids. Runs before the write. */
  assertEditable(input: {
    module: string;
    ids: readonly string[];
    operation: "update" | "delete";
  }): Promise<void>;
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
  return {
    ...(submitter ? { submit: async (events, moves) => submitter.submit?.(events, moves) } : {}),
    async assertEditable(input) {
      for (const o of active) {
        await o.assertEditable(input);
      }
    },
    async afterWrite(event) {
      for (const o of active) {
        await o.afterWrite(event);
      }
    },
    async afterDelete(event) {
      for (const o of active) {
        if (o.afterDelete) {
          await o.afterDelete(event);
        }
      }
    },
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
