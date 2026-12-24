/** Shared with the browser (ADR 0043). */
export const TRANSFER_LIMITS = {
  /** How often one organization can take over a configuration. */
  receipts: 3,
  /** An organization with this many records or more cannot receive. */
  records: 100_000,
  keyHours: 24,
  packageBytes: 50_000_000,
} as const;

export interface TransferResult {
  /** Items written and items of the receiver that were deleted. */
  written: number;
  deleted: number;
  /** Items of the source that could not come along. */
  leftOut: LeftOut[];
}
export interface LeftOut {
  kind: string;
  module: string | null;
  name: string;
}

export interface IncomingTransfer {
  status: "waiting" | "offered";
  expiresAt: string;
  /** Set once somebody used the key. */
  source: { name: string; sentAt: string; preview: TransferResult } | null;
}
export interface FinishedTransfer {
  id: string;
  direction: "received" | "sent";
  /** Null when nobody used the key. */
  partner: string | null;
  status: "waiting" | "offered" | "done" | "cancelled" | "expired";
  at: string;
  result: TransferResult | null;
}
export interface TransferOverview {
  receipts: number;
  /** What the organization has to delete or change before it can receive. */
  blockers: { modules: string[]; tooManyRecords: boolean };
  incoming: IncomingTransfer | null;
  history: FinishedTransfer[];
}
