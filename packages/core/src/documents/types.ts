/** Read DTOs mirror the browser DocumentsPort without importing the web app. */

/** `view`: open and download. `edit`: also add, rename, replace. `admin`: also share, move, delete. */
export type DocumentLevel = "view" | "edit" | "admin";

export interface DocumentFolder {
  id: string;
  name: string;
  title?: string;
  /** `my`: attachments of own records; `shared`: single items shared with the reader. */
  section: "my" | "team" | "shared";
  /** The reader cannot add anything here. */
  locked: boolean;
  level: DocumentLevel;
}

export interface DocumentItem {
  id: string;
  name: string;
  kind: "folder" | "file";
  uploadedBy: string;
  modifiedBy: string;
  modifiedAt: string;
  createdAt: string;
  /** Id of the folder the reader sees the item in. */
  parentId: string;
  level: DocumentLevel;
  /** Null for a folder. */
  size: number | null;
  mediaType: string | null;
  version: number | null;
  /** Set when the file is an attachment of a CRM record, which is managed on that record. */
  attachment?: { module: string; recordId: string; attachmentId: string };
}

export interface DocumentSort {
  field: "modifiedAt" | "name" | "createdAt" | "size";
  direction: "asc" | "desc";
}

export interface DocumentPathStep {
  id: string;
  name: string;
}

export interface DocumentDetails extends DocumentItem {
  /** Readable ancestors, outermost first; nothing is said about unreadable ones. */
  path: DocumentPathStep[];
  versionCount: number;
  /** Storage used by all versions. */
  totalSize: number;
}

export interface DocumentVersion {
  id: string;
  sequence: number;
  size: number;
  mediaType: string;
  createdBy: string;
  createdAt: string;
  current: boolean;
  /** The older version this one was restored from. */
  restoredFrom: number | null;
}

export interface DocumentShare {
  subject: { type: "user" | "role"; id: string };
  name: string;
  level: DocumentLevel;
}

export interface DocumentShareList {
  /** Name of the person who owns the team folder; always has full access. */
  owner: string;
  shares: DocumentShare[];
}

export interface DocumentShareTargets {
  users: { id: string; name: string }[];
  roles: { id: string; name: string }[];
}

export interface DocumentContent {
  name: string;
  mediaType: string;
  size: number;
  body: ReadableStream<Uint8Array>;
}

/** What to do when the folder already has a file with this name. */
export type DocumentNameConflict = "fail" | "version" | "rename";
