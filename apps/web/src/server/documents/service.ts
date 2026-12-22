import type { OrgContext } from "@crm/core";
import { LocalDiskBlobStore } from "@crm/core/attachments";
import {
  type DocumentDetails,
  type DocumentFolder,
  type DocumentItem,
  type DocumentSort,
  DocumentStore,
} from "@crm/core/documents";
import { ValidationError } from "@crm/core/errors";
import { documentCapabilities } from "./access";
import { isRecordFileId, MY_FOLDERS, RecordFiles } from "./record-files";

export const blobs = new LocalDiskBlobStore();

export function getDocumentStore(ctx: OrgContext): DocumentStore {
  return new DocumentStore(ctx, { blobs, capabilities: documentCapabilities });
}

/** Virtual folder of single items shared from team folders the reader cannot open. */
const SHARED: DocumentFolder = {
  id: "shared",
  name: "Shared with Me",
  section: "shared",
  locked: true,
  level: "view",
};

export async function listDocumentFolders(ctx: OrgContext): Promise<DocumentFolder[]> {
  const store = getDocumentStore(ctx);
  const team = await store.listFolders();
  const shared = await store.listShared(SHARED.id);
  return [MY_FOLDERS, ...(shared.length > 0 ? [SHARED] : []), ...team];
}

export async function listDocumentItems(
  ctx: OrgContext,
  folderId: string,
  sort: DocumentSort,
): Promise<DocumentItem[]> {
  const store = getDocumentStore(ctx);
  if (folderId === SHARED.id) return store.listShared(SHARED.id);
  if (!isRecordFileId(folderId)) return store.listItems(folderId, sort);
  await store.assertEnabled();
  return new RecordFiles(ctx).listItems(folderId, sort);
}

export async function searchDocuments(ctx: OrgContext, query: string): Promise<DocumentItem[]> {
  if (!query.trim()) return [];
  const own = await getDocumentStore(ctx).search(query);
  return [...own, ...(await new RecordFiles(ctx).search(query))].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}

export async function getDocumentDetails(ctx: OrgContext, id: string): Promise<DocumentDetails> {
  const store = getDocumentStore(ctx);
  if (!isRecordFileId(id)) return store.getDetails(id);
  await store.assertEnabled();
  return new RecordFiles(ctx).getDetails(id);
}

const SORT_FIELDS: readonly string[] = ["modifiedAt", "name", "createdAt", "size"];

export function parseDocumentSort(query: Record<string, string>): DocumentSort {
  const field = query.sort_by ?? "modifiedAt";
  const direction = query.sort_order ?? "desc";
  if (direction !== "asc" && direction !== "desc") {
    throw new ValidationError({ sort_order: ["Invalid sort direction."] });
  }
  if (!SORT_FIELDS.includes(field)) {
    throw new ValidationError({ sort_by: ["Invalid sort field."] });
  }
  return { field: field as DocumentSort["field"], direction };
}
