import { once } from "node:events";
import { Readable } from "node:stream";
import { createGunzip, createGzip } from "node:zlib";

/** A finished CSV, kept compressed: the text of a full export is ten times as large. */
export interface ExportFile {
  /** Memory the file takes while it is kept. */
  storedBytes: number;
  /** The CSV as UTF-8; it is unpacked while it is read. */
  stream(): ReadableStream<Uint8Array>;
}

const PART = 64 * 1024;

/** Compresses text as it is written, so the whole CSV never exists in memory. */
export function exportFileWriter() {
  const gzip = createGzip({ level: 1 });
  const chunks: Buffer[] = [];
  gzip.on("data", (chunk: Buffer) => chunks.push(chunk));
  let part: string[] = [];
  let length = 0;
  let bytes = 0;
  const flush = async () => {
    const text = Buffer.from(part.join(""));
    part = [];
    length = 0;
    if (!gzip.write(text)) await once(gzip, "drain");
  };
  return {
    /** UTF-8 size of the CSV so far. */
    get bytes() {
      return bytes;
    },
    write(text: string): Promise<void> | undefined {
      bytes += Buffer.byteLength(text);
      length += text.length;
      part.push(text);
      return length < PART ? undefined : flush();
    },
    async finish(): Promise<ExportFile> {
      await flush();
      const ended = once(gzip, "end");
      gzip.end();
      await ended;
      return {
        storedBytes: chunks.reduce((sum, chunk) => sum + chunk.length, 0),
        stream: () =>
          Readable.toWeb(
            Readable.from(chunks).pipe(createGunzip()),
          ) as unknown as ReadableStream<Uint8Array>,
      };
    },
    /** Frees the compressor of an export that failed. */
    abort() {
      gzip.destroy();
    },
  };
}
