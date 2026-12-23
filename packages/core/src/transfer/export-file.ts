import { once } from "node:events";
import { Readable } from "node:stream";
import { createGunzip, createGzip, type Gzip } from "node:zlib";

/** A finished CSV, kept compressed: the text of a full export is ten times as large. */
export interface ExportFile {
  /** Room the file takes while it is kept. */
  storedBytes: number;
  /** The CSV as UTF-8; it is unpacked while it is read. */
  stream(): ReadableStream<Uint8Array>;
}

/** Compresses text as it is written, so the whole CSV never exists in memory. */
export interface ExportFileWriter {
  /** UTF-8 size of the CSV so far. */
  readonly bytes: number;
  write(text: string): Promise<void> | undefined;
  finish(): Promise<ExportFile>;
  /** Leaves nothing behind of an export that failed. */
  abort(): Promise<void>;
}

/** Keeps the files of finished exports. */
export interface ExportFiles {
  create(orgId: string, id: string): Promise<ExportFileWriter>;
  /** The CSV as UTF-8, or undefined when there is no such file. */
  open(orgId: string, id: string): Promise<ReadableStream<Uint8Array> | undefined>;
  remove(orgId: string, ids: readonly string[]): Promise<void>;
  /** Ids of the exports that have a file, unfinished ones too. */
  list(orgId: string): Promise<string[]>;
}

const PART = 64 * 1024;

export const unpacked = (packed: Readable): ReadableStream<Uint8Array> => {
  const text = createGunzip();
  // A file that cannot be read to its end breaks the download off instead of looking complete.
  packed.on("error", (error) => text.destroy(error));
  text.on("close", () => packed.destroy());
  return Readable.toWeb(packed.pipe(text)) as unknown as ReadableStream<Uint8Array>;
};

/** The writer shared by every place a file can go; `target` takes the compressed bytes. */
export function gzipWriter(target: {
  /** Connects the compressor; settles once everything it wrote is kept. */
  start(gzip: Gzip): Promise<ExportFile>;
  discard(): Promise<void>;
}): ExportFileWriter {
  const gzip = createGzip({ level: 1 });
  const kept = target.start(gzip);
  // Reported by the next write or by `finish`, whichever comes first.
  kept.catch(() => undefined);
  let part: string[] = [];
  let length = 0;
  let bytes = 0;
  const flush = async () => {
    const text = Buffer.from(part.join(""));
    part = [];
    length = 0;
    if (gzip.destroyed) await kept;
    if (!gzip.write(text)) await Promise.race([once(gzip, "drain"), kept]);
  };
  return {
    get bytes() {
      return bytes;
    },
    write(text) {
      bytes += Buffer.byteLength(text);
      length += text.length;
      part.push(text);
      return length < PART ? undefined : flush();
    },
    async finish() {
      await flush();
      gzip.end();
      return kept;
    },
    async abort() {
      gzip.destroy();
      await kept.catch(() => undefined);
      await target.discard();
    },
  };
}

/** Keeps the compressed bytes in memory: tests, and services without a place for files. */
export function exportFileWriter(
  keep: (file: ExportFile) => void = () => undefined,
  discard: () => void = () => undefined,
): ExportFileWriter {
  return gzipWriter({
    start: (gzip) =>
      new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        gzip.on("data", (chunk: Buffer) => chunks.push(chunk));
        gzip.on("error", reject);
        gzip.on("close", () => reject(new Error("The export was aborted.")));
        gzip.on("end", () => {
          const file = {
            storedBytes: chunks.reduce((sum, chunk) => sum + chunk.length, 0),
            stream: () => unpacked(Readable.from(chunks)),
          };
          keep(file);
          resolve(file);
        });
      }),
    discard: async () => discard(),
  });
}

export function createMemoryExportFiles(): ExportFiles {
  const files = new Map<string, ExportFile>();
  const key = (orgId: string, id: string) => `${orgId}/${id}`;
  return {
    create: async (orgId, id) =>
      exportFileWriter(
        (file) => files.set(key(orgId, id), file),
        () => files.delete(key(orgId, id)),
      ),
    open: async (orgId, id) => files.get(key(orgId, id))?.stream(),
    async remove(orgId, ids) {
      for (const id of ids) files.delete(key(orgId, id));
    },
    list: async (orgId) =>
      [...files.keys()]
        .filter((name) => name.startsWith(`${orgId}/`))
        .map((name) => name.slice(orgId.length + 1)),
  };
}
