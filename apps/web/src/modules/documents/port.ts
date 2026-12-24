import type {
  DocumentDetails,
  DocumentFolder,
  DocumentItem,
  DocumentLevel,
  DocumentNameConflict,
  DocumentShareList,
  DocumentShareTargets,
  DocumentSort,
  DocumentVersion,
} from "@crm/core/documents";

export type {
  DocumentDetails,
  DocumentFolder,
  DocumentItem,
  DocumentLevel,
  DocumentNameConflict,
  DocumentShareList,
  DocumentShareTargets,
  DocumentSort,
  DocumentVersion,
};

export interface UploadOptions {
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export type DocumentShareInput = { type: "user" | "role"; id: string; level: DocumentLevel };

/** Everything the Documents screen needs; the browser adapter is `createHttpDocumentsPort`. */
export interface DocumentsPort {
  listFolders(): Promise<readonly DocumentFolder[]>;
  /** Direct children of a root folder or sub-folder. */
  listItems(folderId: string, sort: DocumentSort): Promise<readonly DocumentItem[]>;
  search(query: string): Promise<readonly DocumentItem[]>;
  listTrash(): Promise<readonly DocumentItem[]>;
  getDetails(id: string): Promise<DocumentDetails>;
  createFolder(name: string, parentId: string | null): Promise<DocumentItem>;
  rename(id: string, name: string): Promise<DocumentItem>;
  move(id: string, parentId: string): Promise<DocumentItem>;
  trash(id: string): Promise<void>;
  restore(id: string): Promise<DocumentItem>;
  deleteForever(id: string): Promise<void>;
  /** Rejects with a `ConflictError` when `onConflict` is `fail` and the name is taken. */
  upload(
    folderId: string,
    file: File,
    onConflict: DocumentNameConflict,
    options?: UploadOptions,
  ): Promise<DocumentItem>;
  uploadVersion(id: string, file: File, options?: UploadOptions): Promise<DocumentItem>;
  listVersions(id: string): Promise<readonly DocumentVersion[]>;
  restoreVersion(id: string, versionId: string): Promise<DocumentItem>;
  listShares(id: string): Promise<DocumentShareList>;
  setShares(id: string, shares: readonly DocumentShareInput[]): Promise<DocumentShareList>;
  listShareTargets(): Promise<DocumentShareTargets>;
  readContent(item: DocumentItem, versionId?: string): Promise<Blob>;
}

/** The search over all folders. The reference has none on this page, so its field is not shown. */
export const DOCUMENT_SEARCH = { shown: false };
