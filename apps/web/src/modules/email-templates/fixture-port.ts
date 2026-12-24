import type {
  EmailTemplateContent,
  EmailTemplateFolder,
  EmailTemplatesPort,
  TemplateSharee,
} from "./port";

const DAY = Date.parse("2026-10-20T09:00:00Z");

/** Templates kept in memory, for component tests. */
export function createFixtureTemplatesPort(
  seed: readonly (Partial<EmailTemplateContent> & { name: string })[] = [],
  folders: EmailTemplateFolder[] = [],
): EmailTemplatesPort {
  let count = 0;
  const make = (input: Partial<EmailTemplateContent> & { name: string }): EmailTemplateContent => ({
    id: `template-${++count}`,
    subject: "",
    bodyHtml: "",
    attachments: [],
    module: "Leads",
    status: "active",
    visibility: "private",
    folderId: null,
    createdBy: "Alex Morgan",
    modifiedBy: "Alex Morgan",
    modifiedAt: new Date(DAY - count * 86_400_000).toISOString(),
    lastUsedAt: null,
    isFavorite: false,
    isMine: true,
    isAssociated: false,
    ...input,
  });
  const templates = new Map(seed.map(make).map((row) => [row.id, row]));
  const shares = new Map<string, (TemplateSharee & { name: string })[]>();
  const files = new Map<string, File>();
  const store = (file: File) => {
    const id = crypto.randomUUID();
    files.set(id, file);
    return id;
  };
  const readStored = async (id: string) => {
    const file = files.get(id);
    if (!file) throw new Error("No such file");
    return file;
  };
  /** Turns the chosen file ids into the template's attachments, as the server does. */
  const stored = <T extends { attachmentIds?: readonly string[] }>({
    attachmentIds,
    ...input
  }: T) =>
    attachmentIds
      ? {
          ...input,
          attachments: attachmentIds.map((id) => ({
            id,
            name: files.get(id)?.name ?? id,
            size: files.get(id)?.size ?? 0,
          })),
        }
      : input;
  const users = [{ id: "user-1", name: "Sam Lee" }];
  const roles = [{ id: "role-1", name: "Manager" }];
  const find = (id: string) => {
    const row = templates.get(id);
    if (!row) throw new Error("No such template");
    return row;
  };
  const change = (id: string, input: Partial<EmailTemplateContent>) => {
    const row = { ...find(id), ...input };
    templates.set(id, row);
    return row;
  };
  const add = (row: EmailTemplateContent) => {
    templates.set(row.id, row);
    return row;
  };
  return {
    list: async () => ({ templates: [...templates.values()], folders: [...folders] }),
    get: async (id) => find(id),
    create: async (input) => add(make(stored(input))),
    update: async (id, input) => change(id, stored(input)),
    clone: async (id, name) => {
      const { id: _id, ...source } = find(id);
      return add(
        make({ ...source, name, visibility: "private", isFavorite: false, isAssociated: false }),
      );
    },
    remove: async (id) => void templates.delete(id),
    setFavorite: async (id, isFavorite) => void change(id, { isFavorite }),
    getSharing: async (id) => ({
      visibility: find(id).visibility,
      shares: shares.get(id) ?? [],
      targets: { users, roles },
    }),
    async setSharing(id, sharing) {
      change(id, { visibility: sharing.visibility });
      shares.set(
        id,
        sharing.shares.map((share) => ({
          ...share,
          name: [...users, ...roles].find((entry) => entry.id === share.id)?.name ?? "",
        })),
      );
    },
    async createFolder(name) {
      const folder = { id: `folder-${folders.length + 1}`, name, isMine: true };
      folders.push(folder);
      return folder;
    },
    async renameFolder(id, name) {
      for (const folder of folders) if (folder.id === id) folder.name = name;
    },
    async removeFolder(id) {
      folders.splice(
        folders.findIndex((folder) => folder.id === id),
        1,
      );
      for (const row of templates.values())
        if (row.folderId === id) change(row.id, { folderId: null });
    },
    listMergeFields: async (module) => [
      { module, name: "Last_Name", label: "Last Name" },
      { module, name: "Company", label: "Company" },
    ],
    listUnsubscribeLinks: async () => [{ id: "default", name: "" }],
    preview: async ({ subject, bodyHtml }) => ({
      subject: subject.replace(/\$\{[^}]+\}/g, "Value"),
      bodyHtml: bodyHtml.replace(/\$\{[^}]+\}/g, "Value"),
      recordId: "record-1",
      records: [{ id: "record-1", name: "Example Record" }],
    }),
    uploadAttachment: async (file) => ({ id: store(file), name: file.name, size: file.size }),
    uploadImage: async (file) => ({ imageId: store(file) }),
    readAttachment: readStored,
    readImage: readStored,
    render: async (id) => {
      const { subject, bodyHtml, attachments } = find(id);
      return { subject, bodyHtml, hasFiles: attachments.length > 0 || bodyHtml.includes("cid:") };
    },
  };
}
