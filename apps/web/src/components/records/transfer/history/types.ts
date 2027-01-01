import type {
  ExportJob,
  ImportJob,
  ImportUndoEffect,
  RefusedRows,
  TransferModule,
} from "@crm/core";
import type { MessageKey } from "@/i18n/catalogs";

export type {
  Actor,
  ExportJob,
  ImportJob,
  ImportRowResult,
  RowOutcome,
  TransferModule,
} from "@crm/core";

export type ImportTab = "import" | "history";
export interface ImportHistoryProps {
  tab?: ImportTab;
  importHref?: (module: TransferModule) => string;
  /** Modules the viewer may import into; the others are not listed. */
  canImport?(module: TransferModule): boolean;
  jobs: ImportJob[];
  loading?: boolean;
  /** What the undo of an import would delete now. */
  loadUndo(job: ImportJob): Promise<ImportUndoEffect>;
  onUndo(job: ImportJob, confirmed: string): Promise<void>;
  canUndo(job: ImportJob): boolean;
  /** The skipped and failed rows as they stood in the file. */
  loadRefused?(job: ImportJob): Promise<RefusedRows>;
  moduleLabel(m: TransferModule): string;
}
export interface ExportHistoryProps {
  /** Modules the viewer may export; the actions of other lines are not offered. */
  canExport?(m: TransferModule): boolean;
  jobs: ExportJob[];
  loading?: boolean;
  downloadHref(job: ExportJob): string;
  onRetry(job: ExportJob): void;
  moduleLabel(m: TransferModule): string;
}

/** Why a finished export has no file any more. */
export const LOST_FILE_KEYS = {
  expired: "records.transfer.fileExpired",
  dropped: "records.transfer.fileDropped",
  missing: "records.transfer.fileMissing",
  erased: "records.transfer.fileErased",
} as const satisfies Partial<Record<ExportJob["file"], MessageKey>>;

export { TRANSFER_MODULES } from "@crm/core/transfer/types";

export const IMPORT_STATUS_KEYS = {
  running: "records.transfer.statusRunning",
  completed: "records.transfer.statusCompleted",
  completed_with_warnings: "records.transfer.statusCompletedWithWarnings",
  completed_with_errors: "records.transfer.statusCompletedWithErrors",
  failed: "records.transfer.statusFailed",
  undone: "records.transfer.statusUndone",
} as const satisfies Record<ReturnType<typeof displayStatus>, MessageKey>;

import { displayStatus } from "../import/issues";

export { reasonMessage } from "../import/types";
export { displayStatus };
