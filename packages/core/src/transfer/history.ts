import type { SourceTable } from "./source-table";
import type { TransferModule } from "./types";

export const UPLOAD_TTL = 30 * 60 * 1000;
export const HISTORY_DAYS = 7;
/** The lines of the export history outlive their files. */
export const EXPORT_LIST_TTL = 180 * 24 * 60 * 60 * 1000;
export const HISTORY_TTL = HISTORY_DAYS * 24 * 60 * 60 * 1000;
/** Compressed export files kept per organization: about ten exports of the largest size. */
export const EXPORT_FILES_BYTES = 256 * 1024 * 1024;

export interface Upload extends SourceTable {
  id: string;
  userId: string;
  module: TransferModule;
  fileName: string;
  dependentField?: string;
  at: number;
}
/**
 * Files that were uploaded and not imported yet. They stay in the memory of one process: after a
 * restart the wizard asks for the file again.
 */
export function createUploads() {
  const orgs = new Map<string, Map<string, Upload>>();
  return (orgId: string, now: number): Map<string, Upload> => {
    let uploads = orgs.get(orgId);
    if (!uploads) {
      uploads = new Map();
      orgs.set(orgId, uploads);
    }
    for (const [id, upload] of uploads) if (now - upload.at >= UPLOAD_TTL) uploads.delete(id);
    return uploads;
  };
}
