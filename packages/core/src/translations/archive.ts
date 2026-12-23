import { inflateRawSync } from "node:zlib";
import { AppError, errorText } from "../errors";
import { MAX_TRANSLATION_BYTES } from "./file";
import { TRANSLATION_LANGUAGES } from "./model";

const damaged = () =>
  new AppError("validation", errorText("translationArchive", "The archive cannot be read."));
const tooLarge = () =>
  new AppError("file_too_large", errorText("translationFileSize", "The file is too large."));

const END = 0x06054b50;
const ENTRY = 0x02014b50;
const LOCAL = 0x04034b50;

/**
 * The text files of a zip archive, as the export writes it or a person packs it again. What a
 * file unpacks to is bounded by what is really inflated, never by the sizes the archive claims.
 */
export function readTranslationArchive(bytes: Uint8Array): { name: string; bytes: Uint8Array }[] {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files: { name: string; bytes: Uint8Array }[] = [];
  let left = MAX_TRANSLATION_BYTES;
  try {
    let end = data.length - 22;
    const first = Math.max(0, end - 0xffff);
    while (end >= first && data.readUInt32LE(end) !== END) end--;
    if (end < first) throw damaged();
    let at = data.readUInt32LE(end + 16);
    for (let count = data.readUInt16LE(end + 10); count > 0; count--) {
      if (data.readUInt32LE(at) !== ENTRY) throw damaged();
      const encrypted = (data.readUInt16LE(at + 8) & 1) === 1;
      const method = data.readUInt16LE(at + 10);
      const size = data.readUInt32LE(at + 20);
      const nameLength = data.readUInt16LE(at + 28);
      const name = data.toString("utf8", at + 46, at + 46 + nameLength);
      const local = data.readUInt32LE(at + 42);
      at += 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
      const base = name.split(/[\\/]/).pop() ?? "";
      // Folders, and the shadow files a Mac adds to an archive.
      if (!/\.txt$/i.test(base) || base.startsWith("._")) continue;
      if (files.length === TRANSLATION_LANGUAGES.length || encrypted) throw damaged();
      if (data.readUInt32LE(local) !== LOCAL) throw damaged();
      const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
      const packed = data.subarray(start, start + size);
      if (packed.length !== size || (method !== 0 && method !== 8)) throw damaged();
      if (method === 0 && packed.length > left) throw tooLarge();
      const text =
        method === 0 ? packed : inflateRawSync(packed, { maxOutputLength: Math.max(left, 1) });
      left -= text.length;
      files.push({ name: base, bytes: text });
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    if ((error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") throw tooLarge();
    throw damaged();
  }
  if (!files.length)
    throw new AppError("empty_file", errorText("translationFileEmpty", "The file is empty."));
  return files;
}
