import type { OrgContext } from "@crm/core";
import type { AccessSnapshot } from "@crm/core/access";
import { NotFoundError } from "@crm/core/errors";
import type { RecordData } from "@crm/core/records";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RecordFiles } from "./record-files";

const mocks = vi.hoisted(() => ({
  access: null as unknown as AccessSnapshot,
  members: [
    {
      userId: "u-1",
      name: "Example User",
      firstName: "Example",
      lastName: "User",
      email: "user@example.test",
      role: "admin" as const,
      joinedAt: new Date("2026-01-10T09:00:00Z"),
    },
  ],
  attachments: [] as RecordData[],
  recordsByKey: new Map<string, RecordData>(),
  modulesByName: new Map<string, { apiName: string; pluralLabel: string }>(),
}));

vi.mock("@crm/core", async (original) => ({
  ...(await original<object>()),
  listMembers: async () => mocks.members,
}));
vi.mock("@crm/core/access", async (original) => ({
  ...(await original<object>()),
  getAccessSnapshot: async () => mocks.access,
}));
vi.mock("@crm/core/records/fixture", async (original) => ({
  ...(await original<object>()),
  openRecordStore: async () => {},
  createFixtureAttachmentLifecycle: () => ({
    isReady: () => true,
    mediaType: () => "application/pdf",
  }),
}));
vi.mock("@/lib/records", () => ({
  getRecordService: () => ({
    list: async () => ({ records: mocks.attachments, moreRecords: false }),
    get: async (module: string, id: string) => {
      const found = mocks.recordsByKey.get(`${module}:${id}`);
      if (!found) throw new NotFoundError();
      return found;
    },
    getModule: async (module: string) => {
      const found = mocks.modulesByName.get(module);
      if (!found) throw new NotFoundError();
      return found;
    },
  }),
}));

const ctx: OrgContext = {
  orgId: "org-1",
  orgSlug: "acme",
  orgName: "Acme",
  userId: "u-1",
  role: "admin",
};

function accessWith(
  profileKind: "administrator" | "standard",
  deniedModules: readonly string[] = [],
  attachmentsView = true,
): AccessSnapshot {
  const denied = new Set(deniedModules);
  const full = { view: true, create: true, edit: true, delete: true };
  const none = { view: false, create: false, edit: false, delete: false };
  const modules: Record<string, typeof full> = {};
  for (const name of [
    "Leads",
    "Contacts",
    "Accounts",
    "Deals",
    "Tasks",
    "Meetings",
    "Calls",
    "CustomModule5",
  ]) {
    modules[name] = denied.has(name) ? none : full;
  }
  return {
    profileKind,
    closedApps: new Set(),
    permissions: {
      modules,
      features: {
        attachments: { view: attachmentsView, create: true, delete: true },
      },
    },
  } as unknown as AccessSnapshot;
}

function attach(id: string, module: string, recordId: string, fileName: string, time: string) {
  mocks.attachments.push({
    id,
    fields: {
      $type: "file",
      File_Name: fileName,
      Size: 2048,
      Parent_Id: { module, id: recordId },
      Created_By: "u-1",
      Modified_By: "u-1",
      Created_Time: time,
      Modified_Time: time,
    },
  });
}

beforeEach(() => {
  mocks.access = accessWith("administrator");
  mocks.attachments = [];
  mocks.recordsByKey = new Map();
  mocks.modulesByName = new Map([
    ["CustomModule5", { apiName: "CustomModule5", pluralLabel: "Properties" }],
  ]);
});

describe("RecordFiles", () => {
  it("shows empty always-present standard folders and hides Leads when empty", async () => {
    const store = new RecordFiles(ctx);
    const items = await store.listItems("my", { field: "name", direction: "asc" });
    expect(items.map((item) => item.name)).toEqual([
      "Accounts",
      "Activities",
      "Calls",
      "Contacts",
      "Deals",
    ]);
    expect(await store.listItems("my-Deals", { field: "name", direction: "asc" })).toEqual([]);
    const details = await store.getDetails("my-Deals");
    expect(details).toMatchObject({
      id: "my-Deals",
      name: "Deals",
      kind: "folder",
      path: [{ id: "my", name: "My Folders" }],
    });
    await expect(store.listItems("my-Leads", { field: "name", direction: "asc" })).rejects.toThrow(
      NotFoundError,
    );
  });

  it("shows a custom module's plural label in list, breadcrumb, details and search", async () => {
    mocks.recordsByKey.set("CustomModule5:rec-1", {
      id: "rec-1",
      fields: { Owner: "u-1", Name: "North Villa" },
    });
    attach("f-1", "CustomModule5", "rec-1", "deed.pdf", "2026-10-05T10:00:00Z");

    const store = new RecordFiles(ctx);
    const root = await store.listItems("my", { field: "name", direction: "asc" });
    const custom = root.find((item) => item.id === "my-CustomModule5");
    expect(custom?.name).toBe("Properties");

    const moduleDetails = await store.getDetails("my-CustomModule5");
    expect(moduleDetails.name).toBe("Properties");

    const recordFolders = await store.listItems("my-CustomModule5", {
      field: "name",
      direction: "asc",
    });
    expect(recordFolders.map((item) => ({ id: item.id, name: item.name }))).toEqual([
      { id: "my-CustomModule5-rec-1", name: "North Villa" },
    ]);

    // Old record folder address keeps working and holds one Attachments folder.
    const insideRecord = await store.listItems("my-CustomModule5-rec-1", {
      field: "name",
      direction: "asc",
    });
    expect(insideRecord.map((item) => ({ id: item.id, name: item.name, kind: item.kind }))).toEqual(
      [{ id: "my-CustomModule5-rec-1-attachments", name: "Attachments", kind: "folder" }],
    );

    const files = await store.listItems("my-CustomModule5-rec-1-attachments", {
      field: "name",
      direction: "asc",
    });
    expect(files.map((item) => item.name)).toEqual(["deed.pdf"]);

    const fileDetails = await store.getDetails("att-f-1");
    expect(fileDetails.path).toEqual([
      { id: "my", name: "My Folders" },
      { id: "my-CustomModule5", name: "Properties" },
      { id: "my-CustomModule5-rec-1", name: "North Villa" },
      { id: "my-CustomModule5-rec-1-attachments", name: "Attachments" },
    ]);

    // Search finds the custom module by its plural label, not its internal name.
    expect((await store.search("prop")).map((item) => item.name)).toContain("Properties");
    expect(await store.search("CustomModule5")).toEqual([]);
  });

  it("hides folders for modules the reader may not view", async () => {
    mocks.access = accessWith("standard", ["Deals", "Tasks", "Meetings", "CustomModule5"]);
    mocks.recordsByKey.set("CustomModule5:rec-1", {
      id: "rec-1",
      fields: { Owner: "u-1", Name: "Hidden" },
    });
    attach("f-1", "CustomModule5", "rec-1", "secret.pdf", "2026-10-05T10:00:00Z");

    const store = new RecordFiles(ctx);
    const root = await store.listItems("my", { field: "name", direction: "asc" });
    expect(root.map((item) => item.name)).toEqual(["Accounts", "Calls", "Contacts"]);
    await expect(store.listItems("my-Deals", { field: "name", direction: "asc" })).rejects.toThrow(
      NotFoundError,
    );
    await expect(store.getDetails("my-Activities")).rejects.toThrow(NotFoundError);
    await expect(store.getDetails("att-f-1")).rejects.toThrow(NotFoundError);
  });
});
