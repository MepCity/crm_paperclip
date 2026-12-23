import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ZipWriter } from "./zip-writer";

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "crm-zip-"));
});
afterEach(() => rm(folder, { recursive: true, force: true }));

async function* blocks(count: number, text: string) {
  for (let index = 0; index < count; index++) yield Buffer.from(text);
}

it("writes an archive that the system's own tool reads back", async () => {
  const file = path.join(folder, "a.zip");
  const zip = await ZipWriter.create(file, new Date("2026-12-23T10:20:30Z"));
  await zip.add("Data/Müşteri.csv", blocks(3, "çğş,1\r\n"));
  await zip.add("Data/empty.csv", blocks(0, ""));
  await zip.add("Files/big.bin", blocks(40, "x".repeat(65_536)));
  const size = await zip.finish();

  expect((await stat(file)).size).toBe(size);
  expect((await stat(file)).mode & 0o077).toBe(0);
  expect(size).toBeLessThan(100_000);
  execFileSync("python3", [
    "-I",
    "-c",
    `import sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None
assert z.namelist() == ["Data/Müşteri.csv", "Data/empty.csv", "Files/big.bin"], z.namelist()
assert z.read("Data/Müşteri.csv").decode() == "çğş,1\\r\\n" * 3
assert z.read("Data/empty.csv") == b""
assert z.read("Files/big.bin") == b"x" * 65536 * 40`,
    file,
  ]);
});

it("passes a failing source on and stops when it is asked to", async () => {
  const zip = await ZipWriter.create(path.join(folder, "b.zip"));
  await expect(
    zip.add(
      "a",
      (async function* () {
        yield Buffer.from("a");
        throw new Error("source broke");
      })(),
    ),
  ).rejects.toThrow("source broke");
  await expect(zip.add("b", blocks(5, "b"), AbortSignal.abort())).rejects.toThrow();
  await zip.abort();
});

it("never overwrites a file", async () => {
  const file = path.join(folder, "c.zip");
  await (await ZipWriter.create(file)).finish();
  const before = await readFile(file);
  await expect(ZipWriter.create(file)).rejects.toThrow("EEXIST");
  expect(await readFile(file)).toEqual(before);
});
