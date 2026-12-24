/** Why a reviewer sends a record back. */
export const REJECT_REASONS = ["invalid_entry", "data_insufficient", "data_mismatch"] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];
