import { access, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDiskExportFiles } from "./disk-export-files";
import { createMemoryExportFiles } from "./export-file";

let root: string;
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "exports-"));
});
afterAll(() => rm(root, { recursive: true, force: true }));
const read = async (body: ReadableStream<Uint8Array> | undefined) =>
  body && (await new Response(body).text());

describe.each([
  ["memory", () => createMemoryExportFiles()],
  ["disk", () => createDiskExportFiles(root)],
] as const)("export files: %s", (kind, create) => {
  const files = create;
  it("gives back what was written, compressed while it is kept", async () => {
    const store = files();
    const writer = await store.create("org", "one");
    const line = "Yılmaz,İstanbul\r\n".repeat(5_000);
    for (let part = 0; part < 20; part++) await writer.write(line);
    const file = await writer.finish();
    expect(writer.bytes).toBe(Buffer.byteLength(line) * 20);
    expect(file.storedBytes).toBeGreaterThan(0);
    expect(file.storedBytes).toBeLessThan(writer.bytes / 10);
    expect(await read(await store.open("org", "one"))).toBe(line.repeat(20));
    expect(await store.open("other", "one")).toBeUndefined();
    expect(await store.list("org")).toEqual(["one"]);
    await store.remove("org", ["one", "never-there"]);
    expect(await store.open("org", "one")).toBeUndefined();
    expect(await store.list("org")).toEqual([]);
  });

  it("keeps nothing of an export that was given up", async () => {
    const store = files();
    const writer = await store.create("org", "two");
    await writer.write("a".repeat(100_000));
    await writer.abort();
    expect(await store.list("org")).toEqual([]);
    const late = await store.create("org", "three");
    await late.write("a");
    await late.finish();
    await late.abort();
    expect(await store.list("org"), kind).toEqual([]);
  });
});

describe("export files on disk", () => {
  it("never offers a file that is not complete", async () => {
    const store = createDiskExportFiles(root);
    const writer = await store.create("half", "one");
    await writer.write("a".repeat(100_000));
    expect(await store.open("half", "one")).toBeUndefined();
    expect(await store.list("half")).toEqual(["one"]);
    await writer.abort();
  });

  it("reports a disk that refuses the file", async () => {
    await writeFile(path.join(root, "blocked"), "a file, not a folder");
    await expect(createDiskExportFiles(root).create("blocked", "one")).rejects.toThrow();
  });

  it("accepts no name that leads out of its folder", async () => {
    const store = createDiskExportFiles(root);
    await expect(store.create("..", "one")).rejects.toThrow("Invalid name");
    await expect(store.create("org", "../one")).rejects.toThrow("Invalid name");
    expect(await store.open("org", "../one")).toBeUndefined();
  });

  it("sweeps old files of any organization and leaves everything else", async () => {
    const store = createDiskExportFiles(root);
    for (const id of ["old", "new"]) {
      const writer = await store.create("swept", id);
      await writer.write("a");
      await writer.finish();
    }
    const old = new Date(Date.now() - 8 * 86_400_000);
    await utimes(path.join(root, "swept", "old.csv.gz"), old, old);
    await writeFile(path.join(root, "swept", "note.txt"), "not ours");
    await utimes(path.join(root, "swept", "note.txt"), old, old);
    await store.sweep();
    expect((await readdir(path.join(root, "swept"))).sort()).toEqual(["new.csv.gz", "note.txt"]);
    await access(path.join(root, "blocked"));
  });
});
