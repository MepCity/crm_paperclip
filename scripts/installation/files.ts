import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, readdir, rename, rm, rmdir } from "node:fs/promises";
import path from "node:path";
import { type FileEntry, InstallationError, sha256OfFile } from "./format";

const code = (error: unknown) => (error as NodeJS.ErrnoException).code;

/**
 * Finished files below a storage folder. Names that start with a dot (uploads under way, what a
 * restore set aside) and archives that are still being written (`<id>.<lease>/`) are left out.
 */
export async function listStoredFiles(root: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (relative: string): Promise<void> => {
    const entries = await readdir(path.join(root, relative), { withFileTypes: true }).catch(
      (error) => {
        if (code(error) === "ENOENT") return [];
        throw error;
      },
    );
    for (const entry of entries) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!entry.name.includes(".")) await walk(name);
      } else if (entry.isFile() && !entry.name.startsWith(".")) found.push(name);
    }
  };
  await walk("");
  return found.sort();
}

/** Copies one file for its owner only; undefined when it is no longer there. */
export async function copyPrivate(
  from: string,
  to: string,
): Promise<Omit<FileEntry, "path"> | undefined> {
  const source = await open(from, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(
    (error) => {
      if (code(error) === "ENOENT") return undefined;
      throw error;
    },
  );
  if (!source) return undefined;
  try {
    await mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
    const target = await open(to, "wx", 0o600);
    try {
      const hash = createHash("sha256");
      let size = 0;
      for await (const chunk of source.createReadStream({ autoClose: false })) {
        hash.update(chunk as Buffer);
        size += (chunk as Buffer).length;
        await target.writeFile(chunk as Buffer);
      }
      await target.sync();
      return { size, sha256: hash.digest("hex") };
    } finally {
      await target.close();
    }
  } finally {
    await source.close();
  }
}

const listNames = (folder: string) =>
  readdir(folder).catch((error) => {
    if (code(error) === "ENOENT") return [] as string[];
    throw error;
  });

const ASIDE = ".before-restore-";
const STAGING = ".restoring-";
/** What an earlier restore set aside does not make a folder "in use". */
const inUse = (name: string) => !name.startsWith(ASIDE) && !name.startsWith(STAGING);

export const isEmptyRoot = async (root: string) => !(await listNames(root)).some(inUse);

export interface StagedRoot {
  /** Puts the staged files in place; what was there goes to the returned folder. */
  swap(): Promise<string | undefined>;
  undo(): Promise<void>;
  discard(): Promise<void>;
}

/**
 * Copies files into a hidden folder inside `root` and reads them back. It lies inside, so that the
 * swap is a rename even when `root` itself is a mounted disk.
 */
export async function stageFiles(
  from: string,
  root: string,
  files: readonly FileEntry[],
  stamp: string,
): Promise<StagedRoot> {
  const staging = path.join(root, `${STAGING}${stamp}`);
  const aside = path.join(root, `${ASIDE}${stamp}`);
  const discard = () => rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true, mode: 0o700 });
  try {
    for (const file of files) {
      const target = path.join(staging, file.path);
      await copyPrivate(path.join(from, file.path), target);
      const written = await sha256OfFile(target);
      if (written.sha256 !== file.sha256 || written.size !== file.size)
        throw new InstallationError(`A restored file differs from the backup: ${file.path}`);
    }
  } catch (error) {
    await discard();
    throw error;
  }
  const undo: (() => Promise<void>)[] = [];
  const move = async (from: string, to: string) => {
    await rename(from, to);
    undo.push(() => rename(to, from));
  };
  return {
    async swap() {
      const old = (await listNames(root)).filter(inUse);
      if (old.length) await mkdir(aside, { mode: 0o700 });
      for (const name of old) await move(path.join(root, name), path.join(aside, name));
      for (const name of await listNames(staging))
        await move(path.join(staging, name), path.join(root, name));
      await rmdir(staging);
      undo.push(() => mkdir(staging, { mode: 0o700 }).then(() => undefined));
      return old.length ? aside : undefined;
    },
    async undo() {
      for (const step of undo.splice(0).reverse()) await step();
      await rmdir(aside).catch(() => undefined);
    },
    discard,
  };
}
