import { createInflateRaw } from "node:zlib";

const END = 0x06054b50;
const ENTRY = 0x02014b50;
const LOCAL = 0x04034b50;
/** A spreadsheet has a few parts for each sheet; an archive of many more is something else. */
const MAX_PARTS = 5_000;
const CHUNK = 64 * 1024;

export class PackedFileError extends Error {
  constructor(readonly reason: "damaged" | "too_large") {
    super(reason);
    this.name = "PackedFileError";
  }
}
const damaged = () => new PackedFileError("damaged");

/**
 * The parts of a zip archive in memory, unpacked piece by piece. What they unpack to is bounded
 * by what is really inflated, never by the sizes the archive claims, and over all reads together.
 */
export class PackedFile {
  private readonly parts = new Map<string, { packed: Buffer; deflated: boolean }>();

  constructor(
    bytes: Uint8Array,
    private left: number,
  ) {
    const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    try {
      let end = data.length - 22;
      const first = Math.max(0, end - 0xffff);
      while (end >= first && data.readUInt32LE(end) !== END) end--;
      if (end < first) throw damaged();
      let at = data.readUInt32LE(end + 16);
      const count = data.readUInt16LE(end + 10);
      if (count > MAX_PARTS) throw new PackedFileError("too_large");
      for (let index = 0; index < count; index++) {
        if (data.readUInt32LE(at) !== ENTRY) throw damaged();
        const encrypted = (data.readUInt16LE(at + 8) & 1) === 1;
        const method = data.readUInt16LE(at + 10);
        const size = data.readUInt32LE(at + 20);
        const nameLength = data.readUInt16LE(at + 28);
        const local = data.readUInt32LE(at + 42);
        const name = data.toString("utf8", at + 46, at + 46 + nameLength);
        at += 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
        if (name.endsWith("/")) continue;
        if (encrypted || (method !== 0 && method !== 8)) throw damaged();
        if (data.readUInt32LE(local) !== LOCAL) throw damaged();
        const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
        const packed = data.subarray(start, start + size);
        const key = partKey(name);
        // Two parts of one name would let two programs read two different files.
        if (packed.length !== size || this.parts.has(key)) throw damaged();
        this.parts.set(key, { packed, deflated: method === 8 });
      }
    } catch (error) {
      if (error instanceof PackedFileError) throw error;
      // A position outside the data.
      throw damaged();
    }
  }

  has(name: string): boolean {
    return this.parts.has(partKey(name));
  }

  async *read(name: string): AsyncGenerator<Buffer> {
    const part = this.parts.get(partKey(name));
    if (!part) throw damaged();
    const take = (chunk: Buffer) => {
      this.left -= chunk.length;
      if (this.left < 0) throw new PackedFileError("too_large");
      return chunk;
    };
    if (!part.deflated) {
      for (let at = 0; at < part.packed.length; at += CHUNK)
        yield take(part.packed.subarray(at, at + CHUNK));
      return;
    }
    const stream = createInflateRaw({ chunkSize: CHUNK });
    try {
      stream.end(part.packed);
      for await (const chunk of stream) yield take(chunk as Buffer);
    } catch (error) {
      if (error instanceof PackedFileError) throw error;
      throw damaged();
    } finally {
      stream.destroy();
    }
  }
}

/** Part names do not depend on case, and some programs write them with a leading slash. */
const partKey = (name: string) => name.replaceAll("\\", "/").replace(/^\/+/, "").toLowerCase();
