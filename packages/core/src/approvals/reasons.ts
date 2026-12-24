import { foldCase } from "../text";

/** Why a reviewer sends a record back: the reasons an organization starts with. */
export const REJECT_REASONS = ["invalid_entry", "data_insufficient", "data_mismatch"] as const;
export type ReadyReason = (typeof REJECT_REASONS)[number];
export const isReadyReason = (id: string): id is ReadyReason =>
  (REJECT_REASONS as readonly string[]).includes(id);

/** Reasons that can be open at the same time, as in the reference; closed ones do not count. */
export const MAX_REASONS = 10;
/** Closed ones stay for the decisions that used them, so the whole list has its own end. */
export const MAX_KEPT_REASONS = 100;
export const MAX_REASON_NAME = 100;

/** A reason with the name it has or had. Null: a ready one nobody renamed, named by the language. */
export interface NamedReason {
  id: string;
  name: string | null;
}
export interface RejectReason extends NamedReason {
  active: boolean;
}
export interface RejectReasonList {
  revision: number;
  reasons: RejectReason[];
}

/** Two reasons are the same when their names are, whatever the case. */
export const reasonKey = (name: string): string => foldCase(name.trim());
