import { type OrgContext, userNameMap } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { ATTACHMENT_PARENT_MODULES } from "@crm/core/attachments/modules";
import type {
  DocumentDetails,
  DocumentFolder,
  DocumentItem,
  DocumentPathStep,
  DocumentSort,
} from "@crm/core/documents";
import { NotFoundError } from "@crm/core/errors";
import type { RecordData } from "@crm/core/records";
import { createFixtureAttachmentLifecycle, openRecordStore } from "@crm/core/records/fixture";
import { getRecordService } from "@/lib/records";
import { recordName } from "@/server/record-name";

const ROOT = "my";
const PAGE = 100;
/** `my`, `my-<Module>` or `my-<Module>-<recordId>`. */
const FOLDER = /^my(?:-([A-Za-z]+)(?:-([A-Za-z0-9-]+))?)?$/;
const FILE = /^att-([A-Za-z0-9-]+)$/;
const MODULES = ATTACHMENT_PARENT_MODULES.filter((module) => module !== "Notes");

export const isRecordFileId = (id: string) => FOLDER.test(id) || FILE.test(id);

export const MY_FOLDERS: DocumentFolder = {
  id: ROOT,
  name: "My Folders",
  section: "my",
  locked: true,
  level: "view",
};

interface RecordFile {
  module: string;
  recordId: string;
  recordName: string;
  file: RecordData;
  mediaType: string | null;
}

/**
 * My Folders: a read-only view of the files attached to records the reader owns now, as
 * module / record / file. Nothing is copied; the files are managed on their record.
 */
export class RecordFiles {
  private loaded: Promise<RecordFile[]> | undefined;

  constructor(private readonly ctx: OrgContext) {}

  private files(): Promise<RecordFile[]> {
    this.loaded ??= this.load();
    return this.loaded;
  }

  private async load(): Promise<RecordFile[]> {
    const access = await getAccessSnapshot(this.ctx);
    if (access.profileKind !== "administrator" && !access.permissions.features.attachments.view) {
      return [];
    }
    await openRecordStore(this.ctx);
    const records = getRecordService(this.ctx);
    const lifecycle = createFixtureAttachmentLifecycle(this.ctx);
    const parents = new Map<string, Promise<RecordData | null>>();
    const files: RecordFile[] = [];
    for (let page = 1; ; page++) {
      const batch = await records.list("Attachments", {
        viewId: "all-attachments",
        page,
        perPage: PAGE,
        sort: { field: "Created_Time", order: "desc" },
      });
      for (const file of batch.records) {
        const ref = file.fields.Parent_Id;
        if (file.fields.$type !== "file" || !lifecycle.isReady(file.id)) continue;
        if (!ref || typeof ref !== "object" || !("module" in ref) || !("id" in ref)) continue;
        const module = String(ref.module);
        const recordId = String(ref.id);
        if (!MODULES.includes(module)) continue;
        const key = `${module}:${recordId}`;
        let parent = parents.get(key);
        if (!parent) {
          parent = records.get(module, recordId).catch((error: unknown) => {
            if (error instanceof NotFoundError) return null;
            throw error;
          });
          parents.set(key, parent);
        }
        const record = await parent;
        if (!record || record.fields.Owner !== this.ctx.userId) continue;
        files.push({
          module,
          recordId,
          recordName: recordName(module, record),
          file,
          mediaType: lifecycle.mediaType(file.id) ?? null,
        });
      }
      if (!batch.moreRecords) return files;
    }
  }

  private fileItem(entry: RecordFile, names: ReadonlyMap<string, string>): DocumentItem {
    const { fields } = entry.file;
    const user = (id: unknown) => (typeof id === "string" ? (names.get(id) ?? "") : "");
    return {
      id: `att-${entry.file.id}`,
      name: String(fields.File_Name ?? ""),
      kind: "file",
      uploadedBy: user(fields.Created_By),
      modifiedBy: user(fields.Modified_By ?? fields.Created_By),
      modifiedAt: String(fields.Modified_Time ?? fields.Created_Time),
      createdAt: String(fields.Created_Time),
      parentId: `my-${entry.module}-${entry.recordId}`,
      level: "view",
      size: Number(fields.Size) || 0,
      mediaType: entry.mediaType,
      version: null,
      attachment: {
        module: entry.module,
        recordId: entry.recordId,
        attachmentId: entry.file.id,
      },
    };
  }

  /** A folder is as new as the newest file in it. */
  private folderItem(
    id: string,
    name: string,
    parentId: string,
    inside: readonly RecordFile[],
    names: ReadonlyMap<string, string>,
  ): DocumentItem {
    const newest = inside
      .map((entry) => this.fileItem(entry, names))
      .reduce((a, b) => (Date.parse(b.modifiedAt) > Date.parse(a.modifiedAt) ? b : a));
    return {
      ...newest,
      id,
      name,
      kind: "folder",
      parentId,
      size: null,
      mediaType: null,
      attachment: undefined,
    };
  }

  private group(
    files: readonly RecordFile[],
    keyOf: (entry: RecordFile) => string,
  ): Map<string, RecordFile[]> {
    const groups = new Map<string, RecordFile[]>();
    for (const entry of files) {
      const group = groups.get(keyOf(entry));
      if (group) group.push(entry);
      else groups.set(keyOf(entry), [entry]);
    }
    return groups;
  }

  async listItems(folderId: string, sort: DocumentSort): Promise<DocumentItem[]> {
    const match = FOLDER.exec(folderId);
    if (!match) throw new NotFoundError();
    const [, module, recordId] = match;
    const names = await userNameMap(this.ctx);
    const files = (await this.files()).filter(
      (entry) =>
        (module === undefined || entry.module === module) &&
        (recordId === undefined || entry.recordId === recordId),
    );
    // An empty root is a real folder; an empty module or record folder does not exist.
    if (module !== undefined && files.length === 0) throw new NotFoundError();
    const items =
      recordId !== undefined
        ? files.map((entry) => this.fileItem(entry, names))
        : [
            ...this.group(files, (entry) => (module === undefined ? entry.module : entry.recordId)),
          ].map(([key, inside]) =>
            this.folderItem(
              `${folderId}-${key}`,
              module === undefined ? key : (inside[0] as RecordFile).recordName,
              folderId,
              inside,
              names,
            ),
          );
    return sortItems(items, sort);
  }

  async search(query: string): Promise<DocumentItem[]> {
    const text = query.trim().toLowerCase();
    const names = await userNameMap(this.ctx);
    return (await this.files())
      .map((entry) => this.fileItem(entry, names))
      .filter((item) => item.name.toLowerCase().includes(text));
  }

  async getDetails(id: string): Promise<DocumentDetails> {
    const names = await userNameMap(this.ctx);
    const files = await this.files();
    const fileId = FILE.exec(id)?.[1];
    const [, module, recordId] = FOLDER.exec(id) ?? [];
    const inside = files.filter((entry) =>
      fileId !== undefined
        ? entry.file.id === fileId
        : module !== undefined &&
          entry.module === module &&
          (recordId === undefined || entry.recordId === recordId),
    );
    const first = inside[0];
    if (!first) throw new NotFoundError();
    const path: DocumentPathStep[] = [{ id: ROOT, name: MY_FOLDERS.name }];
    const moduleId = `my-${first.module}`;
    const recordFolderId = `${moduleId}-${first.recordId}`;
    if (id !== moduleId) path.push({ id: moduleId, name: first.module });
    if (fileId !== undefined) path.push({ id: recordFolderId, name: first.recordName });
    const item =
      fileId !== undefined
        ? this.fileItem(first, names)
        : recordId !== undefined
          ? this.folderItem(id, first.recordName, moduleId, inside, names)
          : this.folderItem(id, first.module, ROOT, inside, names);
    return { ...item, path, versionCount: item.kind === "file" ? 1 : 0, totalSize: item.size ?? 0 };
  }
}

function sortItems(items: DocumentItem[], sort: DocumentSort): DocumentItem[] {
  const value = (item: DocumentItem) =>
    sort.field === "size" ? (item.size ?? 0) : Date.parse(item[sort.field as "modifiedAt"]);
  return items.sort((a, b) => {
    const order =
      sort.field === "name" ? a.name.localeCompare(b.name) : Math.sign(value(a) - value(b));
    return (sort.direction === "asc" ? order : -order) || a.id.localeCompare(b.id);
  });
}
