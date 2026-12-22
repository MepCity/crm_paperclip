import { describe, expect, it } from "vitest";
import type { AccessData, AccessSnapshot, StoredFieldAccess } from "../access";
import { buildAccessSnapshot, standardPermissions } from "../access";
import { createTransferService } from "../transfer/service";
import type { MergeInput, RecordData, RecordService } from "./contract";
import { createFixtureRecordService } from "./fixture";

/**
 * Every user-driven write path refuses a field the caller may not write (ADR 0017 §4.5).
 * Inline edit, kanban drag, quick create and calendar move are `create`/`update` calls.
 */
let counter = 0;

const RESTRICTED = [
  ["Contacts", "Title"],
  ["Contacts", "Account_Name"],
  ["Contacts", "Owner"],
  ["Contacts", "Tag"],
] as const;

async function setup(access: StoredFieldAccess) {
  const orgId = `org-write-paths-${++counter}`;
  const ctx = {
    orgId,
    orgSlug: "write-paths",
    orgName: "Write paths",
    userId: "bob",
    role: "member" as const,
  };
  const permissions = standardPermissions();
  const { tools } = permissions;
  for (const list of [
    tools.massUpdate,
    tools.changeOwner,
    tools.findAndMerge,
    tools.convert,
    permissions.importModules,
  ] as string[][])
    for (const module of ["Contacts", "Leads"]) if (!list.includes(module)) list.push(module);
  const data: AccessData = {
    orgId,
    userId: "bob",
    version: 1,
    profile: { id: "p", kind: "standard", permissions },
    fieldRows: RESTRICTED.map(([module, field]) => ({ module, field, access })),
    roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: true }],
    members: ["alice", "bob"].map((userId) => ({ userId, roleId: "r", profileId: "p" })),
    groupMembers: [],
    defaults: [],
    rules: [],
  };
  const snapshot: AccessSnapshot = buildAccessSnapshot(data);
  const listMemberIds = async () => ["alice", "bob"];
  const system = createFixtureRecordService(ctx, { listMemberIds });
  const user = createFixtureRecordService(ctx, { listMemberIds, access: async () => snapshot });
  const account = await system.create("Accounts", { Account_Name: "Kept Account" });
  const other = await system.create("Accounts", { Account_Name: "Other Account" });
  const contact = (last: string, title: string, accountId: string) =>
    system.create("Contacts", {
      Last_Name: last,
      Title: title,
      Account_Name: { module: "Accounts", id: accountId },
      Phone: "555 0100",
    });
  const master = await contact("Master", "Kept title", account.id);
  const duplicate = await contact("Duplicate", "Other title", other.id);
  const tag = await system.tags.createTag("Contacts", { name: "Cold" });
  const hot = await system.tags.createTag("Contacts", { name: "Hot" });
  await system.tags.addTags("Contacts", master.id, [tag.id]);
  return { ctx, system, user, account, other, master, duplicate, tag, hot };
}
type World = Awaited<ReturnType<typeof setup>>;

const lead = (w: World) =>
  w.system.create("Leads", { Last_Name: "Prospect", Company: "Prospect Co" });
const merge = (w: World, input: Partial<Pick<MergeInput, "values" | "sources">>) =>
  w.user.merge("Contacts", {
    masterId: w.master.id,
    duplicateIds: [w.duplicate.id],
    values: {},
    ...input,
  });

const refused: Record<string, (w: World) => Promise<unknown>> = {
  create: (w) => w.user.create("Contacts", { Last_Name: "New", Title: "Typed" }),
  clone: (w) =>
    w.user.create("Contacts", { Last_Name: "Copy", Title: "Changed" }, { cloneFrom: w.master.id }),
  update: (w) => w.user.update("Contacts", w.master.id, { Title: "Typed" }),
  "update lookup": (w) =>
    w.user.update("Contacts", w.master.id, {
      Account_Name: { module: "Accounts", id: w.other.id },
    }),
  "mass update": (w) => w.user.massUpdate("Contacts", [w.master.id], { Title: "Typed" }),
  "change owner": (w) => w.user.changeOwner("Contacts", [w.master.id], "alice"),
  "merge values": (w) => merge(w, { values: { Title: "Typed" } }),
  "merge sources": (w) => merge(w, { sources: { Title: w.duplicate.id } }),
  "merge lookup source": (w) => merge(w, { sources: { Account_Name: w.duplicate.id } }),
  "convert into a new contact": async (w) =>
    w.user.convertLead((await lead(w)).id, { contact: { create: { Title: "Typed" } } }),
  "convert into an existing contact": async (w) =>
    w.user.convertLead((await lead(w)).id, {
      contact: { reuseId: w.master.id, update: { Title: "Typed" } },
    }),
  "add a tag": (w) => w.user.tags.addTags("Contacts", w.master.id, [w.hot.id]),
  "remove a tag": (w) => w.user.tags.removeTags("Contacts", w.master.id, [w.tag.id]),
};

async function stored(w: World): Promise<RecordData["fields"]> {
  return (await w.system.get("Contacts", w.master.id)).fields;
}

describe.each(["read_only", "hidden"] as const)("a %s field", (access) => {
  it.each(Object.keys(refused))("is not written by %s", async (path) => {
    const w = await setup(access);
    const before = await stored(w);
    await expect(refused[path]?.(w)).rejects.toMatchObject({ code: "field_forbidden" });
    const after = await stored(w);
    for (const [, field] of RESTRICTED) expect(after[field]).toEqual(before[field]);
    // Nothing was merged away either.
    expect((await w.system.get("Contacts", w.duplicate.id)).id).toBe(w.duplicate.id);
  });

  it.each(["add", "update"] as const)("cannot be mapped by an import (%s)", async (mode) => {
    const w = await setup(access);
    const service = createTransferService({
      records: () => w.user as RecordService,
      authorize: async () => {},
      listActors: async () => [{ id: "bob", name: "Bob" }],
    });
    const upload = await service.previewImport(w.ctx, "Contacts", {
      name: "contacts.csv",
      bytes: new TextEncoder().encode("Phone,Last_Name,Title\n555 0100,Row,Typed\n"),
      charset: "UTF-8",
    });
    // The restricted column cannot be mapped at all.
    await expect(
      service.runImport(w.ctx, "Contacts", upload.uploadId, {
        mode,
        ...(mode === "update" ? { matchField: "Phone" } : {}),
        ignoreEmptyOnUpdate: false,
        mapping: ["Phone", "Last_Name", "Title"].map((field, column) => ({ field, column })),
        defaults: [],
      }),
    ).rejects.toMatchObject({ code: "mapping_system_field" });
    expect((await stored(w)).Title).toBe("Kept title");
  });

  it("keeps the master's value through a merge that says nothing about it", async () => {
    const w = await setup(access);
    const answer = await merge(w, {});
    const after = await stored(w);
    expect(after.Title).toBe("Kept title");
    expect(after.Account_Name).toMatchObject({ id: w.account.id });
    if (access === "hidden") expect(Object.keys(answer.fields)).not.toContain("Title");
    else expect(answer.fields.Title).toBe("Kept title");
  });

  it("is neither filled by an automatic merge nor linked by a conversion", async () => {
    const w = await setup(access);
    await w.system.update("Contacts", w.master.id, { Title: null, Account_Name: null });
    await w.user.convertLead((await lead(w)).id, {
      account: { reuseId: w.account.id },
      contact: { reuseId: w.master.id },
    });
    expect((await stored(w)).Account_Name ?? null).toBeNull();
    await w.user.deduplicate("Contacts", ["Phone"]);
    expect((await stored(w)).Title ?? null).toBeNull();
  });
});

describe("duplicate groups", () => {
  it("never mention a hidden field", async () => {
    const w = await setup("hidden");
    const answers = [
      await w.user.findDuplicateGroups("Contacts", ["Phone"]),
      (await w.user.deduplicate("Contacts", ["Phone"])).conflicts,
    ];
    for (const groups of answers) {
      expect(groups).toHaveLength(1);
      expect(JSON.stringify(groups)).not.toMatch(/Title|Account_Name|Kept|Other title/);
    }
  });
});
