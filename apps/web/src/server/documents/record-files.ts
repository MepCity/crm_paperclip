import { listMembers, type OrgContext } from "@crm/core";
import { type AccessSnapshot, getAccessSnapshot } from "@crm/core/access";
import { isAttachmentParent } from "@crm/core/attachments/modules";
import type {
  DocumentDetails,
  DocumentFolder,
  DocumentItem,
  DocumentPathStep,
  DocumentSort,
} from "@crm/core/documents";
import { isAppError, NotFoundError } from "@crm/core/errors";
import type { RecordData } from "@crm/core/records";
import { createFixtureAttachmentLifecycle, openRecordStore } from "@crm/core/records/fixture";
import { isMadeModule } from "@crm/core/records/made-modules";
import { foldCase } from "@crm/core/text";
import { permissionAllows } from "@/lib/access/route-permission";
import { getRecordService } from "@/lib/records";
import { recordName } from "@/server/record-name";

const ROOT = "my";
const PAGE = 100;
const ATTACHMENTS_SLUG = "attachments";
const ATTACHMENTS_NAME = "Attachments";
const ACTIVITIES_FOLDER = "Activities";
const ACTIVITY_MODULES: ReadonlySet<string> = new Set(["Tasks", "Events"]);

/** Reference CRM folder names shown even while empty, subject to module permissions. */
export const ALWAYS_SHOWN_RECORD_FOLDERS = [
  "Accounts",
  "Contacts",
  "Deals",
  "Calls",
  ACTIVITIES_FOLDER,
] as const;

/** Reference folder names for standard modules (shown verbatim in every language). */
const STANDARD_FOLDER_NAMES: Readonly<Record<string, string>> = {
  Leads: "Leads",
  Contacts: "Contacts",
  Accounts: "Accounts",
  Deals: "Deals",
  Activities: "Activities",
  Tasks: "Tasks",
  Events: "Meetings",
  Meetings: "Meetings",
  Calls: "Calls",
  Campaigns: "Campaigns",
  Cases: "Cases",
  Solutions: "Solutions",
  Products: "Products",
  Quotes: "Quotes",
  Invoices: "Invoices",
  Price_Books: "Price Books",
  Sales_Orders: "Sales Orders",
  Purchase_Orders: "Purchase Orders",
  Vendors: "Vendors",
  Services__s: "Services",
  Appointments__s: "Appointments",
  Partner_Companies: "Partner Companies",
  Partner_Contacts: "Partner Contacts",
  Deal_Registrations: "Deal Registrations",
  Projects: "Projects",
};

/** `my`, `my-<Module>`, `my-<Module>-<recordId>` or `my-<Module>-<recordId>-attachments`. */
const FOLDER = /^my(?:-(\w+)(?:-([A-Za-z0-9-]+?)(-attachments)?)?)?$/;
const FILE = /^att-([A-Za-z0-9-]+)$/;
const ownsFiles = (module: string) => module !== "Notes" && isAttachmentParent(module);
const folderKeyOf = (module: string) => (ACTIVITY_MODULES.has(module) ? ACTIVITIES_FOLDER : module);
const isAlwaysShown = (folderModule: string) =>
  (ALWAYS_SHOWN_RECORD_FOLDERS as readonly string[]).includes(folderModule);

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

interface MemberInfo {
  names: Map<string, string>;
  selfName: string;
  selfJoinedAt: string;
}

/**
 * My Folders: a read-only view of the files attached to records the reader owns now, as
 * module / record / Attachments / file. Nothing is copied; the files are managed on their record.
 */
export class RecordFiles {
  private accessPromise: Promise<AccessSnapshot> | undefined;
  private loaded: Promise<RecordFile[]> | undefined;
  private membersPromise: Promise<MemberInfo> | undefined;
  private readonly labels = new Map<string, Promise<string>>();

  constructor(private readonly ctx: OrgContext) {}

  private access(): Promise<AccessSnapshot> {
    this.accessPromise ??= getAccessSnapshot(this.ctx);
    return this.accessPromise;
  }

  private canViewAttachments(access: AccessSnapshot): boolean {
    return access.profileKind === "administrator" || access.permissions.features.attachments.view;
  }

  private canViewFolder(access: AccessSnapshot, folderModule: string): boolean {
    if (!this.canViewAttachments(access)) return false;
    if (folderModule === ACTIVITIES_FOLDER) {
      return (
        permissionAllows(access, { module: "Tasks", action: "view" }) ||
        permissionAllows(access, { module: "Meetings", action: "view" })
      );
    }
    return permissionAllows(access, { module: folderModule, action: "view" });
  }

  private members(): Promise<MemberInfo> {
    this.membersPromise ??= listMembers(this.ctx).then((members) => {
      const names = new Map(members.map((member) => [member.userId, member.name]));
      const self = members.find((member) => member.userId === this.ctx.userId);
      return {
        names,
        selfName: self?.name ?? "",
        selfJoinedAt: (self?.joinedAt ?? new Date(0)).toISOString(),
      };
    });
    return this.membersPromise;
  }

  private folderLabel(folderModule: string): Promise<string> {
    if (!isMadeModule(folderModule)) {
      return Promise.resolve(STANDARD_FOLDER_NAMES[folderModule] ?? folderModule);
    }
    let pending = this.labels.get(folderModule);
    if (!pending) {
      pending = getRecordService(this.ctx)
        .getModule(folderModule)
        .then((metadata) => metadata.pluralLabel || folderModule)
        .catch((error: unknown) => {
          if (isAppError(error)) return folderModule;
          throw error;
        });
      this.labels.set(folderModule, pending);
    }
    return pending;
  }

  private files(): Promise<RecordFile[]> {
    this.loaded ??= this.load();
    return this.loaded;
  }

  private async load(): Promise<RecordFile[]> {
    const access = await this.access();
    if (!this.canViewAttachments(access)) return [];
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
        if (!ownsFiles(module)) continue;
        if (!permissionAllows(access, { module, action: "view" })) continue;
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

  private matchesModule(entry: RecordFile, folderModule: string): boolean {
    return folderKeyOf(entry.module) === folderModule || entry.module === folderModule;
  }

  private fileItem(
    entry: RecordFile,
    names: ReadonlyMap<string, string>,
    parentId = `my-${folderKeyOf(entry.module)}-${entry.recordId}-${ATTACHMENTS_SLUG}`,
  ): DocumentItem {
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
      parentId,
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

  private emptyFolderItem(
    id: string,
    name: string,
    parentId: string,
    info: MemberInfo,
  ): DocumentItem {
    return {
      id,
      name,
      kind: "folder",
      uploadedBy: info.selfName,
      modifiedBy: info.selfName,
      modifiedAt: info.selfJoinedAt,
      createdAt: info.selfJoinedAt,
      parentId,
      level: "view",
      size: null,
      mediaType: null,
      version: null,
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

  private async rootModuleFolders(
    access: AccessSnapshot,
    files: readonly RecordFile[],
    info: MemberInfo,
  ): Promise<DocumentItem[]> {
    if (!this.canViewAttachments(access)) return [];
    const grouped = this.group(files, (entry) => folderKeyOf(entry.module));
    const keys = new Set<string>();
    for (const folderModule of ALWAYS_SHOWN_RECORD_FOLDERS) {
      if (this.canViewFolder(access, folderModule)) keys.add(folderModule);
    }
    for (const folderModule of grouped.keys()) {
      if (this.canViewFolder(access, folderModule)) keys.add(folderModule);
    }
    return Promise.all(
      [...keys].map(async (key) => {
        const inside = grouped.get(key);
        const label = await this.folderLabel(key);
        return inside && inside.length > 0
          ? this.folderItem(`${ROOT}-${key}`, label, ROOT, inside, info.names)
          : this.emptyFolderItem(`${ROOT}-${key}`, label, ROOT, info);
      }),
    );
  }

  async listItems(folderId: string, sort: DocumentSort): Promise<DocumentItem[]> {
    const match = FOLDER.exec(folderId);
    if (!match) throw new NotFoundError();
    const [, module, recordId, attachments] = match;
    const [access, info, allFiles] = await Promise.all([
      this.access(),
      this.members(),
      this.files(),
    ]);

    if (module === undefined) {
      return sortItems(await this.rootModuleFolders(access, allFiles, info), sort);
    }

    if (!this.canViewFolder(access, module)) throw new NotFoundError();

    const files = allFiles.filter(
      (entry) =>
        this.matchesModule(entry, module) &&
        (recordId === undefined || entry.recordId === recordId),
    );

    if (recordId === undefined) {
      if (files.length === 0) {
        if (isAlwaysShown(module)) return [];
        throw new NotFoundError();
      }
      const items = [...this.group(files, (entry) => entry.recordId)].map(([key, inside]) =>
        this.folderItem(
          `${folderId}-${key}`,
          (inside[0] as RecordFile).recordName,
          folderId,
          inside,
          info.names,
        ),
      );
      return sortItems(items, sort);
    }

    if (files.length === 0) throw new NotFoundError();

    if (!attachments) {
      return [
        this.folderItem(
          `${folderId}-${ATTACHMENTS_SLUG}`,
          ATTACHMENTS_NAME,
          folderId,
          files,
          info.names,
        ),
      ];
    }

    return sortItems(
      files.map((entry) => this.fileItem(entry, info.names, folderId)),
      sort,
    );
  }

  async search(query: string): Promise<DocumentItem[]> {
    const text = foldCase(query.trim());
    if (!text) return [];
    const [access, info, allFiles] = await Promise.all([
      this.access(),
      this.members(),
      this.files(),
    ]);
    if (!this.canViewAttachments(access)) return [];
    const moduleFolders = (await this.rootModuleFolders(access, allFiles, info)).filter((item) =>
      foldCase(item.name).includes(text),
    );
    const recordFolders = [
      ...this.group(allFiles, (entry) => `${folderKeyOf(entry.module)}:${entry.recordId}`),
    ]
      .map(([, inside]) => {
        const first = inside[0] as RecordFile;
        const moduleId = `${ROOT}-${folderKeyOf(first.module)}`;
        return this.folderItem(
          `${moduleId}-${first.recordId}`,
          first.recordName,
          moduleId,
          inside,
          info.names,
        );
      })
      .filter((item) => foldCase(item.name).includes(text));
    const fileItems = allFiles
      .map((entry) => this.fileItem(entry, info.names))
      .filter((item) => foldCase(item.name).includes(text));
    return [...moduleFolders, ...recordFolders, ...fileItems];
  }

  async getDetails(id: string): Promise<DocumentDetails> {
    const [access, info, allFiles] = await Promise.all([
      this.access(),
      this.members(),
      this.files(),
    ]);
    const fileId = FILE.exec(id)?.[1];
    const [, module, recordId, attachments] = FOLDER.exec(id) ?? [];

    if (fileId !== undefined) {
      const first = allFiles.find((entry) => entry.file.id === fileId);
      if (!first) throw new NotFoundError();
      const folderModule = folderKeyOf(first.module);
      const moduleId = `${ROOT}-${folderModule}`;
      const moduleLabel = await this.folderLabel(folderModule);
      const recordFolderId = `${moduleId}-${first.recordId}`;
      const attachmentsFolderId = `${recordFolderId}-${ATTACHMENTS_SLUG}`;
      const path: DocumentPathStep[] = [
        { id: ROOT, name: MY_FOLDERS.name },
        { id: moduleId, name: moduleLabel },
        { id: recordFolderId, name: first.recordName },
        { id: attachmentsFolderId, name: ATTACHMENTS_NAME },
      ];
      const item = this.fileItem(first, info.names, attachmentsFolderId);
      return { ...item, path, versionCount: 1, totalSize: item.size ?? 0 };
    }

    if (module === undefined || !this.canViewFolder(access, module)) throw new NotFoundError();

    const inside = allFiles.filter(
      (entry) =>
        this.matchesModule(entry, module) &&
        (recordId === undefined || entry.recordId === recordId),
    );
    const moduleId = `${ROOT}-${module}`;
    const moduleLabel = await this.folderLabel(module);

    if (recordId === undefined) {
      if (inside.length === 0 && !isAlwaysShown(module)) throw new NotFoundError();
      const path: DocumentPathStep[] = [{ id: ROOT, name: MY_FOLDERS.name }];
      const item =
        inside.length > 0
          ? this.folderItem(id, moduleLabel, ROOT, inside, info.names)
          : this.emptyFolderItem(id, moduleLabel, ROOT, info);
      return { ...item, path, versionCount: 0, totalSize: 0 };
    }

    const first = inside[0];
    if (!first) throw new NotFoundError();
    const recordFolderId = `${moduleId}-${first.recordId}`;
    const path: DocumentPathStep[] = [
      { id: ROOT, name: MY_FOLDERS.name },
      { id: moduleId, name: moduleLabel },
    ];
    if (attachments) {
      path.push({ id: recordFolderId, name: first.recordName });
      const item = this.folderItem(id, ATTACHMENTS_NAME, recordFolderId, inside, info.names);
      return { ...item, path, versionCount: 0, totalSize: 0 };
    }
    const item = this.folderItem(id, first.recordName, moduleId, inside, info.names);
    return { ...item, path, versionCount: 0, totalSize: 0 };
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
