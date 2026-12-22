import { type ApiFetchFn, apiFetch, CRM_ORG_HEADER } from "@/lib/api/client/fetch";
import { uploadFile } from "@/lib/api/client/upload";
import { decodeError } from "@/lib/api/wire/errors";
import type {
  DocumentDetails,
  DocumentFolder,
  DocumentItem,
  DocumentShareList,
  DocumentShareTargets,
  DocumentsPort,
  DocumentVersion,
} from "@/modules/documents/port";

const BASE = "/crm/v2.2/documents";
const LEVELS: readonly unknown[] = ["view", "edit", "admin"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFolder(v: unknown): v is DocumentFolder {
  return (
    isRecord(v) &&
    typeof v.id === "string" &&
    typeof v.name === "string" &&
    (v.section === "my" || v.section === "team" || v.section === "shared") &&
    typeof v.locked === "boolean" &&
    LEVELS.includes(v.level) &&
    (v.title === undefined || typeof v.title === "string")
  );
}

function isItem(v: unknown): v is DocumentItem {
  return (
    isRecord(v) &&
    typeof v.id === "string" &&
    typeof v.name === "string" &&
    (v.kind === "folder" || v.kind === "file") &&
    typeof v.parentId === "string" &&
    typeof v.uploadedBy === "string" &&
    typeof v.modifiedBy === "string" &&
    typeof v.modifiedAt === "string" &&
    typeof v.createdAt === "string" &&
    LEVELS.includes(v.level) &&
    (v.size === null || typeof v.size === "number")
  );
}

function isDetails(v: unknown): v is DocumentDetails {
  return isItem(v) && Array.isArray((v as Partial<DocumentDetails>).path);
}

function isVersion(v: unknown): v is DocumentVersion {
  return isRecord(v) && typeof v.id === "string" && typeof v.sequence === "number";
}

function malformed(): never {
  throw new Error("Malformed documents response");
}

function list<T>(body: unknown, guard: (v: unknown) => v is T): T[] {
  if (!isRecord(body) || !Array.isArray(body.data) || !body.data.every(guard)) return malformed();
  return body.data;
}

function one<T>(body: unknown, guard: (v: unknown) => v is T): T {
  const rows = list(body, guard);
  return rows.length === 1 ? (rows[0] as T) : malformed();
}

function object<T>(body: unknown, ...keys: string[]): T {
  if (!isRecord(body) || !isRecord(body.data)) return malformed();
  const { data } = body;
  return keys.every((key) => Array.isArray(data[key])) ? (data as T) : malformed();
}

/** Browser `DocumentsPort` over HTTP. */
export function createHttpDocumentsPort(
  orgSlug: string,
  fetcher: ApiFetchFn = (path, options) => apiFetch(orgSlug, path, options),
): DocumentsPort {
  const item = (id: string) => `${BASE}/items/${encodeURIComponent(id)}`;
  const folder = (id: string) => `${BASE}/folders/${encodeURIComponent(id)}`;
  return {
    async listFolders() {
      return list(await fetcher(`${BASE}/folders`), isFolder);
    },
    async listItems(folderId, sort) {
      const query = new URLSearchParams({ sort_by: sort.field, sort_order: sort.direction });
      return list(await fetcher(`${folder(folderId)}/items?${query}`), isItem);
    },
    async search(query) {
      return list(await fetcher(`${BASE}/search?${new URLSearchParams({ q: query })}`), isItem);
    },
    async listTrash() {
      return list(await fetcher(`${BASE}/trash`), isItem);
    },
    async getDetails(id) {
      return one(await fetcher(`${item(id)}/details`), isDetails);
    },
    async createFolder(name, parentId) {
      const body = { name, parentId };
      return one(await fetcher(`${BASE}/folders`, { method: "POST", body }), isItem);
    },
    async rename(id, name) {
      return one(await fetcher(item(id), { method: "PATCH", body: { name } }), isItem);
    },
    async move(id, parentId) {
      return one(await fetcher(item(id), { method: "PATCH", body: { parentId } }), isItem);
    },
    async trash(id) {
      await fetcher(item(id), { method: "DELETE" });
    },
    async restore(id) {
      return one(await fetcher(`${item(id)}/restore`, { method: "POST" }), isItem);
    },
    async deleteForever(id) {
      await fetcher(`${item(id)}?permanent=true`, { method: "DELETE" });
    },
    async upload(folderId, file, onConflict, options) {
      const path = `${folder(folderId)}/files?on_conflict=${onConflict}`;
      return one(await uploadFile(orgSlug, path, file, options), isItem);
    },
    async uploadVersion(id, file, options) {
      return one(await uploadFile(orgSlug, `${item(id)}/versions`, file, options), isItem);
    },
    async listVersions(id) {
      return list(await fetcher(`${item(id)}/versions`), isVersion);
    },
    async restoreVersion(id, versionId) {
      const path = `${item(id)}/versions/${encodeURIComponent(versionId)}/restore`;
      return one(await fetcher(path, { method: "POST" }), isItem);
    },
    async listShares(id) {
      return object<DocumentShareList>(await fetcher(`${item(id)}/shares`), "shares");
    },
    async setShares(id, shares) {
      const options = { method: "PUT", body: { shares } };
      return object<DocumentShareList>(await fetcher(`${item(id)}/shares`, options), "shares");
    },
    async listShareTargets() {
      const body = await fetcher(`${BASE}/share_targets`);
      return object<DocumentShareTargets>(body, "users", "roles");
    },
    async readContent(source, versionId) {
      const { attachment } = source;
      const path = attachment
        ? `/crm/v2.2/${[attachment.module, attachment.recordId, "Attachments", attachment.attachmentId].map(encodeURIComponent).join("/")}`
        : `${item(source.id)}/content${versionId ? `?version=${encodeURIComponent(versionId)}` : ""}`;
      const response = await fetch(path, {
        credentials: "same-origin",
        headers: { [CRM_ORG_HEADER]: orgSlug },
      });
      if (!response.ok) {
        throw decodeError(response.status, await response.json().catch(() => null));
      }
      return response.blob();
    },
  };
}
