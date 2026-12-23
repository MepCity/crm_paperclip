import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, open, readFile } from "node:fs/promises";
import path from "node:path";
import type { KeyCheck, SettingState } from "./settings";

/** Layout of a backup folder. Raise the number when an older restore could misread a newer backup. */
export const FORMAT = 1;
export const MANIFEST = "manifest.json";
/** SHA-256 of the manifest; written last, so a folder without it is not a finished backup. */
export const MANIFEST_SUM = "manifest.sha256";
export const FOLDER_PREFIX = "crm-backup-";

/** Something the operator can act on; the commands print its message without a stack. */
export class InstallationError extends Error {
  override name = "InstallationError";
}

export type RootName = "attachments" | "backups" | "exports";
export type Roots = Record<RootName, string>;

export interface FileEntry {
  /** Relative to its folder, with forward slashes. */
  path: string;
  size: number;
  sha256: string;
}
export interface TableEntry {
  schema: string;
  name: string;
  columns: { name: string; type: string }[];
  rows: number;
  /** Sum of the SHA-256 of every row: the same for the same rows in any order. */
  digest: string;
  file: FileEntry;
}
export interface SequenceEntry {
  schema: string;
  name: string;
  value: string;
  called: boolean;
}
export interface Manifest {
  format: number;
  createdAt: string;
  /** The moment all tables show. */
  snapshotAt: string;
  postgres: {
    version: number;
    encoding: string;
    localeProvider: string;
    collate: string;
    ctype: string;
    locale: string | null;
  };
  migrations: { name: string; hash: string }[];
  tables: TableEntry[];
  sequences: SequenceEntry[];
  /** Rules, rights and shape of the database, one line each; compared after a restore. */
  catalog: string[];
  /** A backup made before a folder existed does not name it. */
  files: Partial<Record<RootName, FileEntry[]>>;
  /** Files that the database names and that were already wrong when the backup was made. */
  fileProblems: { root: RootName; path: string; problem: "missing" | "different" }[];
  settings: SettingState[];
  keyChecks: KeyCheck[];
}

export function safeRelativePath(value: string): boolean {
  return (
    value.length > 0 &&
    !value.includes("\\") &&
    !value.includes("\0") &&
    value.split("/").every((part) => part !== "" && part !== "." && part !== "..")
  );
}

export async function sha256OfFile(file: string): Promise<{ size: number; sha256: string }> {
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk as Buffer);
    size += (chunk as Buffer).length;
  }
  return { size, sha256: hash.digest("hex") };
}

/** Writes a file that only its owner can read and waits until it is on the disk. */
export async function writePrivate(file: string, content: string): Promise<void> {
  const handle = await open(file, "wx", 0o600);
  try {
    await handle.writeFile(content);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Every file of the backup as `[path inside the backup, entry]`. */
export function* contentsOf(manifest: Manifest): Generator<[string, FileEntry]> {
  for (const table of manifest.tables) yield [table.file.path, table.file];
  for (const root of Object.keys(manifest.files) as RootName[])
    for (const file of manifest.files[root] ?? []) yield [`files/${root}/${file.path}`, file];
}

/** Reads the manifest and compares every file of the backup with it. Changes nothing. */
export async function checkBackup(folder: string): Promise<Manifest> {
  const damaged = (what: string) => new InstallationError(`The backup is damaged: ${what}`);
  const read = async (name: string) =>
    readFile(path.join(folder, name), "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
      throw new InstallationError(
        `This folder holds no finished backup: ${name} is missing. An interrupted backup cannot be restored.`,
      );
    });
  const sum = (await read(MANIFEST_SUM)).trim();
  const text = await read(MANIFEST);
  if (createHash("sha256").update(text).digest("hex") !== sum)
    throw damaged(`${MANIFEST} was changed after the backup was made`);
  const manifest = JSON.parse(text) as Manifest;
  if (manifest.format !== FORMAT)
    throw new InstallationError(
      `The backup has format ${manifest.format}; this version of the application reads format ${FORMAT}.`,
    );
  for (const [name, entry] of contentsOf(manifest)) {
    if (!safeRelativePath(entry.path)) throw damaged("a file name leaves its folder");
    const file = path.join(folder, name);
    const info = await lstat(file).catch(() => undefined);
    if (!info?.isFile()) throw damaged(`${name} is missing`);
    if (info.size !== entry.size) throw damaged(`${name} has the wrong size`);
    if ((await sha256OfFile(file)).sha256 !== entry.sha256)
      throw damaged(`${name} has the wrong checksum`);
  }
  return manifest;
}
