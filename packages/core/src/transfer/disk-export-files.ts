import { createWriteStream } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { defaultAttachmentsRoot } from "../attachments/local-disk-blob-store";
import { type ExportFiles, gzipWriter, unpacked } from "./export-file";
import { HISTORY_TTL } from "./history";

/** Next to the attachments and the backups. Never a public folder. */
export const defaultExportsRoot = () =>
  process.env.MEP_EXPORTS_DIR || path.join(path.dirname(defaultAttachmentsRoot()), "exports");

const NAME = /^[A-Za-z0-9_-]{1,64}$/;
const DONE = ".csv.gz";
const PART = ".part";
/** Files of a mail merge (ADR 0052) lie beside the exports and are as short-lived. */
export const MERGE_PREFIX = "merge-";
const absent = (error: NodeJS.ErrnoException) => {
  if (error.code === "ENOENT") return undefined;
  throw error;
};

/**
 * Export files on the local disk, compressed. A file gets its final name once it is complete, so
 * a half-written one is never offered.
 */
export function createDiskExportFiles(root?: string): ExportFiles & {
  /** Removes what is older than any history, also of organizations that no longer exist. */
  sweep(now?: Date): Promise<void>;
} {
  const base = () => path.resolve(/* turbopackIgnore: true */ root ?? defaultExportsRoot());
  /** The dot keeps unfinished files out of a backup of the installation. */
  const place = (orgId: string, id: string, ending: string) => {
    if (!NAME.test(orgId) || !NAME.test(id)) throw new Error("Invalid name of an export file.");
    return path.join(
      /* turbopackIgnore: true */ base(),
      orgId,
      (ending === PART ? "." : "") + id + ending,
    );
  };
  return {
    async create(orgId, id) {
      const part = place(orgId, id, PART);
      const done = place(orgId, id, DONE);
      await mkdir(path.dirname(part), { recursive: true, mode: 0o700 });
      return gzipWriter({
        async start(gzip) {
          await pipeline(gzip, createWriteStream(part, { mode: 0o600, flush: true }));
          const { size } = await stat(part);
          await rename(part, done);
          return {
            storedBytes: size,
            stream: () => {
              throw new Error("Open the stored file instead.");
            },
          };
        },
        discard: async () => {
          await rm(part, { force: true });
          await rm(done, { force: true });
        },
      });
    },
    async open(orgId, id) {
      if (!NAME.test(id)) return undefined;
      const file = await open(place(orgId, id, DONE), "r").catch(absent);
      return file && unpacked(file.createReadStream());
    },
    async remove(orgId, ids) {
      for (const id of ids)
        for (const ending of [DONE, PART]) await rm(place(orgId, id, ending), { force: true });
    },
    async list(orgId) {
      const names = (await readdir(path.join(base(), orgId)).catch(absent)) ?? [];
      return [...new Set(names.map((name) => name.replace(/^\./, "").split(".")[0] ?? ""))].filter(
        (id) => NAME.test(id),
      );
    },
    async sweep(now = new Date()) {
      for (const orgId of (await readdir(base()).catch(absent)) ?? []) {
        if (!NAME.test(orgId)) continue;
        const folder = path.join(base(), orgId);
        for (const name of await readdir(folder).catch(() => [])) {
          const file = path.join(folder, name);
          const info = await stat(file).catch(absent);
          if (
            info?.isFile() &&
            (name.endsWith(DONE) || name.endsWith(PART) || name.startsWith(MERGE_PREFIX)) &&
            now.getTime() - info.mtimeMs > HISTORY_TTL
          )
            await rm(file, { force: true });
        }
      }
    },
  };
}
