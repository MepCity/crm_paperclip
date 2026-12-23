import { type FileHandle, open } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { constants, crc32, createDeflateRaw } from "node:zlib";

/** Sizes follow the content (bit 3) and names are UTF-8 (bit 11). */
const FLAGS = 0x0808;
const DEFLATED = 8;
/** Larger archives need another format; the backup starts a new part long before. */
const MAX_BYTES = 0xffff_ffff;
const MAX_ENTRIES = 0xffff;

interface Entry {
  name: Buffer;
  crc: number;
  size: number;
  compressed: number;
  offset: number;
}

const dosTime = (at: Date) =>
  (((at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1)) >>> 0) &
  0xffff;
const dosDate = (at: Date) =>
  (((at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate()) & 0xffff;

/** Writes a ZIP file entry by entry; at no time more than a few blocks are in memory. */
export class ZipWriter {
  private readonly entries: Entry[] = [];
  private offset = 0;

  private constructor(
    private readonly file: FileHandle,
    private readonly at: Date,
  ) {}

  static async create(path: string, at = new Date()): Promise<ZipWriter> {
    return new ZipWriter(await open(path, "wx", 0o600), at);
  }

  /** Bytes written so far. */
  get bytes(): number {
    return this.offset;
  }
  get count(): number {
    return this.entries.length;
  }

  private async write(chunk: Uint8Array): Promise<void> {
    if (this.offset + chunk.byteLength > MAX_BYTES) throw new Error("The archive is too large.");
    await this.file.writeFile(chunk);
    this.offset += chunk.byteLength;
  }

  async add(
    path: string,
    content: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
    signal?: AbortSignal,
  ): Promise<void> {
    if (this.entries.length >= MAX_ENTRIES) throw new Error("The archive has too many entries.");
    const entry: Entry = {
      name: Buffer.from(path),
      crc: 0,
      size: 0,
      compressed: 0,
      offset: this.offset,
    };
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(FLAGS, 6);
    header.writeUInt16LE(DEFLATED, 8);
    header.writeUInt16LE(dosTime(this.at), 10);
    header.writeUInt16LE(dosDate(this.at), 12);
    header.writeUInt16LE(entry.name.byteLength, 26);
    await this.write(Buffer.concat([header, entry.name]));
    const start = this.offset;
    await pipeline(
      Readable.from(content, { objectMode: false }),
      async function* (chunks: AsyncIterable<Buffer>) {
        for await (const chunk of chunks) {
          entry.crc = crc32(chunk, entry.crc);
          entry.size += chunk.byteLength;
          yield chunk;
        }
      },
      createDeflateRaw({ level: constants.Z_BEST_SPEED }),
      async (chunks: AsyncIterable<Buffer>) => {
        for await (const chunk of chunks) await this.write(chunk);
      },
      ...(signal ? [{ signal }] : []),
    );
    if (entry.size > MAX_BYTES) throw new Error("The archive is too large.");
    entry.compressed = this.offset - start;
    const sizes = Buffer.alloc(16);
    sizes.writeUInt32LE(0x08074b50, 0);
    sizes.writeUInt32LE(entry.crc, 4);
    sizes.writeUInt32LE(entry.compressed, 8);
    sizes.writeUInt32LE(entry.size, 12);
    await this.write(sizes);
    this.entries.push(entry);
  }

  /** Writes the table of contents, makes the file durable and returns its size. */
  async finish(): Promise<number> {
    const start = this.offset;
    for (const entry of this.entries) {
      const row = Buffer.alloc(46);
      row.writeUInt32LE(0x02014b50, 0);
      row.writeUInt16LE(20, 4);
      row.writeUInt16LE(20, 6);
      row.writeUInt16LE(FLAGS, 8);
      row.writeUInt16LE(DEFLATED, 10);
      row.writeUInt16LE(dosTime(this.at), 12);
      row.writeUInt16LE(dosDate(this.at), 14);
      row.writeUInt32LE(entry.crc, 16);
      row.writeUInt32LE(entry.compressed, 20);
      row.writeUInt32LE(entry.size, 24);
      row.writeUInt16LE(entry.name.byteLength, 28);
      row.writeUInt32LE(entry.offset, 42);
      await this.write(Buffer.concat([row, entry.name]));
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.entries.length, 8);
    end.writeUInt16LE(this.entries.length, 10);
    end.writeUInt32LE(this.offset - start, 12);
    end.writeUInt32LE(start, 16);
    await this.write(end);
    await this.file.sync();
    await this.file.close();
    return this.offset;
  }

  /** Lets go of the file of an archive that failed. */
  async abort(): Promise<void> {
    await this.file.close().catch(() => undefined);
  }
}
