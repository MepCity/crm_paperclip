import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sweepAbandonedBlobs } from "../attachments/content-blobs";
import { FilePolicyError } from "../attachments/file-policy";
import { LocalDiskBlobStore } from "../attachments/local-disk-blob-store";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { removeMember, withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, addTestMember, createTestOrganization } from "../testing";
import { type DocumentCapabilities, DocumentStore, listShareTargets } from "./service";

const ALL: DocumentCapabilities = { view: true, createTeamFolder: true, editTeamFolder: true };
const NEWEST = { field: "modifiedAt", direction: "desc" } as const;

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "documents-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const store = (ctx: OrgContext, can: DocumentCapabilities = ALL) =>
  new DocumentStore(ctx, { blobs: new LocalDiskBlobStore(dir), capabilities: async () => can });

const text = (content: string, fileName = "notes.txt") => ({
  fileName,
  size: Buffer.byteLength(content),
  body: new Blob([content]).stream() as ReadableStream<Uint8Array>,
});

const read = async (s: DocumentStore, id: string, version?: string) =>
  new Response((await s.readContent(id, version)).body).text();

/** Files left on disk, staging included. */
async function filesOnDisk(): Promise<string[]> {
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
}

const blobRows = (ctx: OrgContext) =>
  withOrg(
    ctx,
    async (tx) =>
      (await tx.execute(sql`select id from content_blobs where organization_id = ${ctx.orgId}`))
        .rows.length,
  );

const missing = "00000000-0000-7000-8000-000000000000";

describe("documents", () => {
  it("keeps folders, files, versions and bytes for a store opened later", async () => {
    const { ctx } = await createTestOrganization();
    const first = store(ctx);
    const root = await first.createFolder({ name: "Projects" });
    const nested = await first.createFolder({ name: "Site A", parentId: root.id });
    const file = await first.uploadFile(nested.id, text("one"));
    await first.uploadVersion(file.id, text("two"));

    const later = store(ctx);
    expect((await later.listFolders()).map((f) => [f.name, f.level, f.locked])).toEqual([
      ["Projects", "admin", false],
    ]);
    expect((await later.listItems(root.id, NEWEST)).map((i) => i.name)).toEqual(["Site A"]);
    const [item] = await later.listItems(nested.id, NEWEST);
    expect(item).toMatchObject({ name: "notes.txt", size: 3, version: 2, mediaType: "text/plain" });
    expect(await read(later, file.id)).toBe("two");
    const versions = await later.listVersions(file.id);
    expect(versions.map((v) => [v.sequence, v.current])).toEqual([
      [2, true],
      [1, false],
    ]);
    expect(await read(later, file.id, versions[1]?.id)).toBe("one");

    await later.restoreVersion(file.id, versions[1]?.id as string);
    expect(await read(later, file.id)).toBe("one");
    expect((await later.listVersions(file.id)).map((v) => [v.sequence, v.restoredFrom])).toEqual([
      [3, 1],
      [2, null],
      [1, null],
    ]);
    const details = await later.getDetails(file.id);
    expect(details.path.map((step) => step.name)).toEqual(["Projects", "Site A"]);
    expect(details).toMatchObject({ versionCount: 3, totalSize: 9 });
  });

  it("answers a stranger, an outsider and a missing id alike", async () => {
    const { ctx } = await createTestOrganization();
    const colleague = await addTestMember(ctx, "admin");
    const foreign = await createTestOrganization();
    const owner = store(ctx);
    const root = await owner.createFolder({ name: "Private" });
    const file = await owner.uploadFile(root.id, text("secret"));

    for (const other of [store(colleague.ctx), store(foreign.ctx)]) {
      expect(await other.listFolders()).toEqual([]);
      expect(await other.search("notes")).toEqual([]);
      expect(await other.listTrash()).toEqual([]);
      for (const id of [file.id, missing, "not-an-id"]) {
        await expect(other.getItem(id)).rejects.toBeInstanceOf(NotFoundError);
        await expect(other.getDetails(id)).rejects.toBeInstanceOf(NotFoundError);
        await expect(other.readContent(id)).rejects.toBeInstanceOf(NotFoundError);
        await expect(other.listVersions(id)).rejects.toBeInstanceOf(NotFoundError);
        await expect(other.listShares(id)).rejects.toBeInstanceOf(NotFoundError);
        await expect(other.setShares(id, [])).rejects.toBeInstanceOf(NotFoundError);
        await expect(other.rename(id, "x")).rejects.toBeInstanceOf(NotFoundError);
        await expect(other.trash(id)).rejects.toBeInstanceOf(NotFoundError);
        await expect(other.restore(id)).rejects.toBeInstanceOf(NotFoundError);
        await expect(other.deleteForever(id)).rejects.toBeInstanceOf(NotFoundError);
        await expect(other.uploadVersion(id, text("x"))).rejects.toBeInstanceOf(NotFoundError);
      }
      await expect(other.listItems(root.id, NEWEST)).rejects.toBeInstanceOf(NotFoundError);
      await expect(other.uploadFile(root.id, text("x"))).rejects.toBeInstanceOf(NotFoundError);
    }
    // The bytes of the refused uploads were never kept.
    expect(await filesOnDisk()).toHaveLength(1);
  });

  it("hides everything when the profile has no Documents", async () => {
    const { ctx } = await createTestOrganization();
    const root = await store(ctx).createFolder({ name: "Projects" });
    const off = store(ctx, { ...ALL, view: false });
    await expect(off.listFolders()).rejects.toBeInstanceOf(NotFoundError);
    await expect(off.listItems(root.id, NEWEST)).rejects.toBeInstanceOf(NotFoundError);
    const limited = store(ctx, { view: true, createTeamFolder: false, editTeamFolder: false });
    await expect(limited.createFolder({ name: "New" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(limited.rename(root.id, "New")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(limited.trash(root.id)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("limits a viewer and an editor to their level, and ends access with the share", async () => {
    const { ctx } = await createTestOrganization();
    const { ctx: member } = await addTestMember(ctx, "member");
    const owner = store(ctx);
    const reader = store(member);
    const root = await owner.createFolder({ name: "Projects" });
    const file = await owner.uploadFile(root.id, text("one"));

    await owner.setShares(root.id, [{ type: "user", id: member.userId, level: "view" }]);
    expect((await reader.listFolders()).map((f) => [f.name, f.locked])).toEqual([
      ["Projects", true],
    ]);
    expect(await read(reader, file.id)).toBe("one");
    for (const refused of [
      () => reader.uploadFile(root.id, text("x", "x.txt")),
      () => reader.createFolder({ name: "x", parentId: root.id }),
      () => reader.rename(file.id, "x"),
      () => reader.uploadVersion(file.id, text("x")),
      () => reader.listShares(root.id),
      () => reader.trash(file.id),
    ]) {
      await expect(refused()).rejects.toBeInstanceOf(ForbiddenError);
    }

    await owner.setShares(root.id, [{ type: "user", id: member.userId, level: "edit" }]);
    await reader.uploadVersion(file.id, text("two"));
    const own = await reader.uploadFile(root.id, text("x", "x.txt"));
    expect((await reader.rename(own.id, "renamed")).name).toBe("renamed.txt");
    const [, first] = await reader.listVersions(file.id);
    for (const refused of [
      () => reader.trash(own.id),
      () => reader.move(own.id, root.id),
      () => reader.setShares(root.id, []),
      () => reader.restoreVersion(file.id, first?.id as string),
      () => reader.rename(root.id, "Mine"),
    ]) {
      await expect(refused()).rejects.toBeInstanceOf(ForbiddenError);
    }

    await owner.setShares(root.id, []);
    await expect(reader.readContent(own.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await reader.listFolders()).toEqual([]);
  });

  it("shares with everyone in a role, and a single file without naming its folder", async () => {
    const { ctx } = await createTestOrganization();
    const { ctx: member } = await addAccessTestMember(ctx, { profile: "standard" });
    const targets = await listShareTargets(ctx);
    const roleId = await withOrg(ctx, async (tx) => {
      const result = await tx.execute(sql`select role_id from member_access
        where organization_id = ${ctx.orgId} and user_id = ${member.userId}`);
      return (result.rows[0] as { role_id: string }).role_id;
    });
    expect(targets.roles.map((role) => role.id)).toContain(roleId);
    const owner = store(ctx);
    const reader = store(member);
    const root = await owner.createFolder({ name: "Hidden parent" });
    const file = await owner.uploadFile(root.id, text("one"));

    await owner.setShares(file.id, [{ type: "role", id: roleId, level: "view" }]);
    expect(await reader.listFolders()).toEqual([]);
    expect((await reader.listShared("shared")).map((i) => [i.name, i.parentId])).toEqual([
      ["notes.txt", "shared"],
    ]);
    expect((await reader.getDetails(file.id)).path).toEqual([]);
    await expect(reader.getItem(root.id)).rejects.toBeInstanceOf(NotFoundError);
    // A folder in Trash takes the files shared from it along.
    await owner.trash(root.id);
    await expect(reader.getItem(file.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await reader.listShared("shared")).toEqual([]);

    const other = await createTestOrganization();
    await owner.restore(root.id);
    await expect(
      owner.setShares(file.id, [{ type: "user", id: other.ctx.userId, level: "view" }]),
    ).rejects.toBeInstanceOf(ValidationError);
    expect((await owner.listShares(file.id)).shares).toHaveLength(1);
  });

  it("gives a folder to the administrators only after its owner has left", async () => {
    const { ctx } = await createTestOrganization();
    const { ctx: member } = await addTestMember(ctx, "member");
    const root = await store(member).createFolder({ name: "Left behind" });
    expect(await store(ctx).listFolders()).toEqual([]);
    await removeMember(ctx, { userId: member.userId });
    expect((await store(ctx).listFolders()).map((f) => [f.id, f.level])).toEqual([
      [root.id, "admin"],
    ]);
  });

  it("asks before using a taken name, then adds a version or a numbered copy", async () => {
    const { ctx } = await createTestOrganization();
    const s = store(ctx);
    const root = await s.createFolder({ name: "Projects" });
    const file = await s.uploadFile(root.id, text("one"));
    await expect(s.uploadFile(root.id, text("two", "NOTES.txt"))).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect((await s.uploadFile(root.id, text("two"), "version")).id).toBe(file.id);
    expect((await s.uploadFile(root.id, text("three"), "rename")).name).toBe("notes (1).txt");
    await expect(s.createFolder({ name: "Notes.TXT", parentId: root.id })).rejects.toBeInstanceOf(
      ConflictError,
    );
    await expect(s.uploadVersion(file.id, text("x", "notes.csv"))).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("leaves nothing behind when an upload fails", async () => {
    const { ctx } = await createTestOrganization();
    const s = store(ctx);
    const root = await s.createFolder({ name: "Projects" });
    const html = "<html><script>alert(1)</script></html>";
    await expect(s.uploadFile(root.id, text(html, "page.html"))).rejects.toBeInstanceOf(
      FilePolicyError,
    );
    await expect(s.uploadFile(root.id, text("<svg/>", "image.svg"))).rejects.toBeInstanceOf(
      FilePolicyError,
    );
    await expect(s.uploadFile(root.id, text(html, "page.png"))).rejects.toBeInstanceOf(
      FilePolicyError,
    );
    await expect(s.uploadFile(root.id, text("", "empty.txt"))).rejects.toBeInstanceOf(
      FilePolicyError,
    );
    // The connection drops after part of the file.
    const broken = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("part"));
      },
      pull(controller) {
        controller.error(new Error("connection lost"));
      },
    });
    await expect(s.uploadFile(root.id, { fileName: "lost.txt", body: broken })).rejects.toThrow();
    await expect(
      s.uploadFile(root.id, { ...text("short", "short.txt"), size: 999 }),
    ).rejects.toBeInstanceOf(FilePolicyError);

    expect(await s.listItems(root.id, NEWEST)).toEqual([]);
    expect(await filesOnDisk()).toEqual([]);
    expect(await blobRows(ctx)).toBe(0);
  });

  it("cleans up what a crash left between the bytes and the row", async () => {
    const { ctx } = await createTestOrganization();
    const blobs = new LocalDiskBlobStore(dir);
    const s = store(ctx);
    const root = await s.createFolder({ name: "Projects" });
    const kept = await s.uploadFile(root.id, text("kept"));
    await withOrg(ctx, (tx) =>
      tx.execute(sql`insert into content_blobs (organization_id, id, state)
        values (${ctx.orgId}, ${missing}, 'pending')`),
    );
    const key = { orgId: ctx.orgId, attachmentId: missing };
    await blobs.stage(key, text("lost").body, { maxBytes: 100 }, { fileName: "lost.txt" });
    await blobs.publish(key);
    // A recent upload may still be running.
    await sweepAbandonedBlobs(ctx, blobs);
    expect(await filesOnDisk()).toHaveLength(2);
    await sweepAbandonedBlobs(ctx, blobs, -1);
    expect(await filesOnDisk()).toHaveLength(1);
    expect(await read(s, kept.id)).toBe("kept");
  });

  it("moves without loops, clashes or losing the way back", async () => {
    const { ctx } = await createTestOrganization();
    const s = store(ctx);
    const a = await s.createFolder({ name: "A" });
    const b = await s.createFolder({ name: "B" });
    const inner = await s.createFolder({ name: "Inner", parentId: a.id });
    const deep = await s.createFolder({ name: "Deep", parentId: inner.id });
    const file = await s.uploadFile(a.id, text("one"));
    await expect(s.move(inner.id, deep.id)).rejects.toBeInstanceOf(ValidationError);
    await expect(s.move(inner.id, inner.id)).rejects.toBeInstanceOf(ValidationError);
    await expect(s.move(a.id, b.id)).rejects.toBeInstanceOf(ValidationError);
    await expect(s.move(file.id, missing)).rejects.toBeInstanceOf(NotFoundError);
    expect((await s.move(file.id, b.id)).parentId).toBe(b.id);
    await s.uploadFile(a.id, text("two"));
    await expect(s.move(file.id, a.id)).rejects.toBeInstanceOf(ConflictError);

    // Two moves that would each be fine alone cannot make a loop together.
    const results = await Promise.allSettled([s.move(inner.id, b.id), s.move(deep.id, a.id)]);
    expect(results.every((result) => result.status === "fulfilled")).toBe(true);
    const x = await s.createFolder({ name: "X", parentId: a.id });
    const y = await s.createFolder({ name: "Y", parentId: a.id });
    const crossed = await Promise.allSettled([s.move(x.id, y.id), s.move(y.id, x.id)]);
    expect(crossed.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("restores from Trash and deletes for good with the bytes", async () => {
    const { ctx } = await createTestOrganization();
    const s = store(ctx);
    const root = await s.createFolder({ name: "Projects" });
    const folder = await s.createFolder({ name: "Old", parentId: root.id });
    const file = await s.uploadFile(folder.id, text("one"));
    await s.uploadVersion(file.id, text("two"));

    await s.trash(folder.id);
    expect(await s.listItems(root.id, NEWEST)).toEqual([]);
    expect((await s.listTrash()).map((i) => i.name)).toEqual(["Old"]);
    await expect(s.readContent(file.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(s.deleteForever(root.id)).rejects.toBeInstanceOf(NotFoundError);
    await s.createFolder({ name: "Old", parentId: root.id });
    expect((await s.restore(folder.id)).name).toBe("Old (1)");
    expect(await read(s, file.id)).toBe("two");

    await s.trash(folder.id);
    await s.deleteForever(folder.id);
    expect(await s.listTrash()).toEqual([]);
    await expect(s.restore(folder.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await filesOnDisk()).toEqual([]);
    expect(await blobRows(ctx)).toBe(0);
  });

  it("searches names as typed, only where the reader may look", async () => {
    const { ctx } = await createTestOrganization();
    const s = store(ctx);
    const root = await s.createFolder({ name: "Projects" });
    await s.uploadFile(root.id, text("1", "100% plan.txt"));
    await s.uploadFile(root.id, text("1", "1000 plan.txt"));
    expect((await s.search("100%")).map((i) => i.name)).toEqual(["100% plan.txt"]);
    expect((await s.search("PLAN")).length).toBe(2);
    expect(await s.search("  ")).toEqual([]);
  });
});
