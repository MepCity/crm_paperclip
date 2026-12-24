/** Where a record is in its review. `rejected` waits for a correction, `waiting_again` has one. */
export const REVIEW_STATES = [
  "waiting",
  "in_progress",
  "rejected",
  "waiting_again",
  "reviewed",
  "closed",
] as const;
export type ReviewState = (typeof REVIEW_STATES)[number];

export interface ReviewWait {
  processId: string;
  /** Rounds that ended with a decision, and how long they had waited for it (seconds). */
  rounds: number;
  average: number | null;
  longest: number | null;
  /** Rounds that wait now, and how long the longest of them has waited so far. */
  open: number;
  longestOpen: number | null;
}
export interface ReviewUsage {
  /** Every review process, deleted ones too when records went through them. */
  processes: { id: string; name: string; module: string; deleted: boolean }[];
  /** Records by the state of their latest review in each process. */
  states: Record<ReviewState, number>;
  /** Records in which a field was approved, and those in which it was rejected, at least once. */
  fields: { module: string; field: string; approved: number; rejected: number }[];
  /** Decisions made before single fields were recorded. */
  decisionsWithoutFields: number;
  /** Records rejected for each reason, the most frequent first; null: only a comment was given. */
  reasons: {
    reason: string | null;
    /** The name it has now, and the other ones it had when it was chosen. Null: a ready name. */
    name: string | null;
    earlier: (string | null)[];
    active: boolean;
    records: number;
  }[];
  waits: ReviewWait[];
}
