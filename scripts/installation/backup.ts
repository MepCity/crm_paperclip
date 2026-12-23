import { createHash } from "node:crypto";
import { mkdir, open, rename, rm } from "node:fs/promises";
import path from "node:path";
import {
  beginSnapshot,
  connect,
  readCatalog,
  readMigrations,
  readSequences,
  readServer,
  referencedFiles,
  writeTables,
} from "./database";
import { copyPrivate, listStoredFiles } from "./files";
import {
  type FileEntry,
  FOLDER_PREFIX,
  FORMAT,
  MANIFEST,
  MANIFEST_SUM,
  type Manifest,
  type RootName,
  type Roots,
  writePrivate,
} from "./format";
import { makeKeyChecks, settingStates } from "./settings";

export interface BackupOptions {
  /** The backup becomes a new folder in here. */
  to: string;
  databaseUrl: string;
  roots: Roots;
  env: Record<string, string | undefined>;
  log?: (line: string) => void;
  /** For tests: runs while the database snapshot is open. */
  duringSnapshot?: () => Promise<void>;
}

/** `2026-01-31T10-20-30-123Z`: sorts by time and is a valid name everywhere. */
export const stampOf = (date: Date) => date.toISOString().replace(/[:.]/g, "-");

/**
 * Backs up a whole installation while the application runs.
 *
 * A stored file never changes after it was published, and it is published before the row that names
 * it is committed. So the files are copied first, then the database is frozen in one snapshot, then
 * the files that arrived in between are added: whatever the snapshot names was on the disk when it
 * was taken. A file deleted meanwhile was usually copied in the first round.
 */
export async function backupInstallation(
  options: BackupOptions,
): Promise<{ folder: string; manifest: Manifest }> {
  const log = options.log ?? (() => undefined);
  const createdAt = new Date();
  const folder = path.join(path.resolve(options.to), `${FOLDER_PREFIX}${stampOf(createdAt)}`);
  const draft = `${folder}.partial`;
  const client = await connect(options.databaseUrl);
  try {
    await mkdir(path.dirname(draft), { recursive: true, mode: 0o700 });
    await mkdir(draft, { mode: 0o700 });
    const names = Object.keys(options.roots) as RootName[];
    const copied: Record<RootName, Map<string, FileEntry>> = {
      attachments: new Map(),
      backups: new Map(),
      exports: new Map(),
    };
    /** Copies what is new and returns what is on the disk now. */
    const copyNew = async (root: RootName): Promise<string[]> => {
      const present = await listStoredFiles(options.roots[root]);
      for (const name of present) {
        if (copied[root].has(name)) continue;
        const written = await copyPrivate(
          path.join(options.roots[root], name),
          path.join(draft, "files", root, name),
        );
        if (written) copied[root].set(name, { path: name, ...written });
      }
      return present;
    };

    log("Copying the stored files");
    for (const root of names) await copyNew(root);

    const snapshotAt = await beginSnapshot(client);
    await options.duringSnapshot?.();
    const referenced = await referencedFiles(client);
    const wanted = {} as Record<RootName, Set<string>>;
    for (const root of names)
      wanted[root] = new Set([
        ...(await copyNew(root)),
        ...referenced.filter((file) => file.root === root).map((file) => file.path),
      ]);
    // Deleted before the snapshot, so nothing in it names them any more.
    for (const root of names)
      for (const name of [...copied[root].keys()])
        if (!wanted[root].has(name)) {
          await rm(path.join(draft, "files", root, name));
          copied[root].delete(name);
        }
    const fileProblems: Manifest["fileProblems"] = referenced.flatMap((file) => {
      const found = copied[file.root].get(file.path);
      if (found && (file.sha256 === null || file.sha256 === found.sha256)) return [];
      return [{ root: file.root, path: file.path, problem: found ? "different" : "missing" }];
    });

    log("Writing the database");
    const tables = await writeTables(client, draft);
    const manifest: Manifest = {
      format: FORMAT,
      createdAt: createdAt.toISOString(),
      snapshotAt,
      postgres: await readServer(client),
      migrations: await readMigrations(client),
      tables,
      sequences: await readSequences(client),
      catalog: await readCatalog(client),
      files: {
        attachments: [...copied.attachments.values()],
        backups: [...copied.backups.values()],
        exports: [...copied.exports.values()],
      },
      fileProblems,
      settings: settingStates(options.env),
      keyChecks: makeKeyChecks(options.env),
    };
    await client.query("COMMIT");

    const text = `${JSON.stringify(manifest, null, 1)}\n`;
    await writePrivate(path.join(draft, MANIFEST), text);
    await writePrivate(
      path.join(draft, MANIFEST_SUM),
      `${createHash("sha256").update(text).digest("hex")}\n`,
    );
    await rename(draft, folder);
    const parent = await open(path.dirname(folder), "r");
    await parent.sync().finally(() => parent.close());
    return { folder, manifest };
  } catch (error) {
    await rm(draft, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  } finally {
    await client.end().catch(() => undefined);
  }
}
