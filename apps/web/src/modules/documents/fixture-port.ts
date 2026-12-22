import { ConflictError, NotFoundError } from "@crm/core/errors";
import type {
  DocumentFolder,
  DocumentItem,
  DocumentShareInput,
  DocumentsPort,
  DocumentVersion,
} from "./port";

const FOLDERS: readonly DocumentFolder[] = [
  { id: "my", name: "My Folders", section: "my", locked: true, level: "view" },
  { id: "team-sales", name: "Sales Team", section: "team", locked: true, level: "view" },
  { id: "team-projects", name: "Projects", section: "team", locked: false, level: "admin" },
];

const ITEMS: readonly DocumentItem[] = [
  item("f0", "Workspace Files", "folder", "my", "2026-10-06T09:30:00Z"),
  item("d0", "Attached.pdf", "file", "f0", "2026-10-06T09:30:00Z"),
  item("f4", "Playbooks", "folder", "team-sales", "2026-10-01T07:45:00Z"),
  item("d4", "Quarterly targets.xlsx", "file", "team-sales", "2026-10-06T14:00:00Z"),
  item("f1", "Proposals", "folder", "team-projects", "2026-09-30T10:00:00Z", "admin"),
  item("f2", "Contracts", "folder", "team-projects", "2026-10-05T09:30:00Z", "admin"),
  item("d1", "Price list.pdf", "file", "team-projects", "2026-10-02T12:00:00Z", "admin"),
  item("f3", "Archive", "folder", "f1", "2026-09-12T08:00:00Z", "admin"),
  item("d2", "Draft proposal.docx", "file", "f1", "2026-09-28T15:20:00Z", "admin"),
];

function item(
  id: string,
  name: string,
  kind: DocumentItem["kind"],
  parentId: string,
  modifiedAt: string,
  level: DocumentItem["level"] = "view",
): DocumentItem {
  const file = kind === "file";
  return {
    id,
    name,
    kind,
    parentId,
    modifiedAt,
    createdAt: modifiedAt,
    level,
    uploadedBy: "Alex Morgan",
    modifiedBy: "Sam Lee",
    size: file ? 1500 : null,
    mediaType: file ? "application/octet-stream" : null,
    version: file ? 1 : null,
  };
}

/** In-memory port for component tests; every call starts from the same documents. */
export function createFixtureDocumentsPort(): DocumentsPort {
  let folders = [...FOLDERS];
  let live = [...ITEMS];
  let trashed: DocumentItem[] = [];
  const shares = new Map<string, readonly DocumentShareInput[]>();
  let next = 1;
  const users = [
    { id: "u1", name: "Alex Morgan" },
    { id: "u2", name: "Sam Lee" },
  ];

  const find = (id: string) => {
    const root = folders.find((folder) => folder.id === id);
    const found =
      live.find((row) => row.id === id) ??
      (root ? item(root.id, root.name, "folder", "", "2026-10-01T00:00:00Z", root.level) : null);
    if (!found) throw new NotFoundError();
    return found;
  };
  const change = (id: string, values: Partial<DocumentItem>) => {
    find(id);
    live = live.map((row) => (row.id === id ? { ...row, ...values } : row));
    return find(id);
  };
  const versions = (id: string): DocumentVersion[] =>
    Array.from({ length: find(id).version ?? 0 }, (_, index) => {
      const sequence = (find(id).version ?? 0) - index;
      return {
        id: `${id}-v${sequence}`,
        sequence,
        size: 1500,
        mediaType: "application/pdf",
        createdBy: "Alex Morgan",
        createdAt: "2026-10-01T00:00:00Z",
        current: index === 0,
        restoredFrom: null,
      };
    });

  const port: DocumentsPort = {
    async listFolders() {
      return folders;
    },
    async listItems(folderId, sort) {
      find(folderId);
      const direction = sort.direction === "desc" ? -1 : 1;
      const value = (row: DocumentItem) => (sort.field === "name" ? row.name : row.modifiedAt);
      return live
        .filter((row) => row.parentId === folderId)
        .sort((a, b) => direction * value(a).localeCompare(value(b)));
    },
    async search(query) {
      return live.filter((row) => row.name.toLowerCase().includes(query.toLowerCase()));
    },
    async listTrash() {
      return trashed;
    },
    async getDetails(id) {
      const found = find(id);
      const path = [];
      for (let parent = found.parentId; parent; parent = find(parent).parentId) {
        path.unshift({ id: parent, name: find(parent).name });
      }
      return { ...found, path, versionCount: found.version ?? 0, totalSize: found.size ?? 0 };
    },
    async createFolder(name, parentId) {
      const id = `new-${next++}`;
      if (parentId === null) {
        folders = [...folders, { id, name, section: "team", locked: false, level: "admin" }];
        return find(id);
      }
      live = [...live, item(id, name, "folder", parentId, "2026-10-07T00:00:00Z", "admin")];
      return find(id);
    },
    async rename(id, name) {
      folders = folders.map((folder) => (folder.id === id ? { ...folder, name } : folder));
      return change(id, { name });
    },
    async move(id, parentId) {
      return change(id, { parentId });
    },
    async trash(id) {
      trashed = [...trashed, find(id)];
      live = live.filter((row) => row.id !== id);
      folders = folders.filter((folder) => folder.id !== id);
    },
    async restore(id) {
      const found = trashed.find((row) => row.id === id);
      if (!found) throw new NotFoundError();
      trashed = trashed.filter((row) => row !== found);
      live = [...live, found];
      return found;
    },
    async deleteForever(id) {
      trashed = trashed.filter((row) => row.id !== id);
    },
    async upload(folderId, file, onConflict, options) {
      options?.onProgress?.(0.5);
      const taken = live.find((row) => row.parentId === folderId && row.name === file.name);
      if (taken && onConflict === "fail") throw new ConflictError("taken");
      if (taken && onConflict === "version") return port.uploadVersion(taken.id, file);
      const id = `new-${next++}`;
      const name = taken ? `Copy of ${file.name}` : file.name;
      live = [...live, item(id, name, "file", folderId, "2026-10-07T00:00:00Z", "admin")];
      return find(id);
    },
    async uploadVersion(id) {
      return change(id, { version: (find(id).version ?? 0) + 1 });
    },
    async listVersions(id) {
      return versions(id);
    },
    async restoreVersion(id) {
      return change(id, { version: (find(id).version ?? 0) + 1 });
    },
    async listShares(id) {
      return {
        owner: "Alex Morgan",
        shares: (shares.get(id) ?? []).map(({ type, id: subject, level }) => ({
          subject: { type, id: subject },
          name: users.find((user) => user.id === subject)?.name ?? "Manager",
          level,
        })),
      };
    },
    async setShares(id, input) {
      shares.set(id, input);
      return port.listShares(id);
    },
    async listShareTargets() {
      return { users, roles: [{ id: "r1", name: "Manager" }] };
    },
    async readContent(source) {
      return new Blob([`content of ${source.name}`]);
    },
  };
  return port;
}
