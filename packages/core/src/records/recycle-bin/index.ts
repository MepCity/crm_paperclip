import type { OrgContext } from "../../tenancy/types";
import type { ModuleApiName, RecordId } from "../contract";

export interface RecycleBinEntry {
  id: string;
  module: ModuleApiName;
  recordId: RecordId;
  name: string;
  deletedBy: string;
  /** Display name of `deletedBy`; absent when the service has no user directory. */
  deletedByName?: string;
  deletedAt: string;
  expiresAt: string;
  /** Records that were deleted with this one and come back with it; absent when there are none. */
  relatedCount?: number;
}
/** A record that is gone for good, by the name it had. */
export type PurgedRecord = Pick<RecycleBinEntry, "module" | "recordId" | "name">;
export interface RecycleBinQuery {
  module?: ModuleApiName;
  name?: string;
  deletedBy?: string;
  /** Case-insensitive substring of the deletion actor; combines with exact deletedBy. */
  deletedByContains?: string;
  /** Calendar day or minute in the reader's time zone. */
  deletedOn?: { date: string; time?: string };
  page?: number;
  perPage?: number;
}
export interface RecycleBinService {
  list(query?: RecycleBinQuery): Promise<{ entries: readonly RecycleBinEntry[]; total: number }>;
  restore(entryIds: readonly string[]): Promise<void>;
  /** Both answer every record the write itself removed, also those deleted with another one. */
  purge(entryIds: readonly string[]): Promise<readonly PurgedRecord[]>;
  empty(): Promise<readonly PurgedRecord[]>;
}
export type RecycleBinServiceFactory = (context: OrgContext) => RecycleBinService;
