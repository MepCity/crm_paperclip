import { deflateRawSync, inflateRawSync } from "node:zlib";
import { ValidationError } from "../errors";
import { zip } from "../transfer/xlsx";
import { CLIENT_CODE_LIMITS } from "./model";
import { filledText } from "./texts";

/** What a widget may hold and how each file is served. Nothing else gets in. */
export const WIDGET_TYPES: Readonly<Record<string, string>> = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  map: "application/json; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  md: "text/plain; charset=utf-8",
  svg: "image/svg+xml; charset=utf-8",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
};
export const widgetFileType = (path: string): string | undefined =>
  WIDGET_TYPES[/\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ""];

type Reason =
  | "widgetArchive"
  | "widgetArchiveSize"
  | "widgetArchiveFiles"
  | "widgetArchiveName"
  | "widgetArchiveLink"
  | "widgetArchiveEncrypted"
  | "widgetArchiveTwice"
  | "widgetArchiveType";
const TEXTS: Readonly<Record<Reason, string>> = {
  widgetArchive: "The file is not a zip archive, or it is damaged.",
  widgetArchiveSize: "The files may have at most {max} MB unpacked.",
  widgetArchiveFiles: "The archive may hold at most {max} files.",
  widgetArchiveName: "A file name in the archive is not allowed: {name}",
  widgetArchiveLink: "The archive holds a link or a special file: {name}",
  widgetArchiveEncrypted: "The archive is encrypted.",
  widgetArchiveTwice: "Two files in the archive have the same name: {name}",
  widgetArchiveType: "Files of this type are not allowed: {name}",
};
const refused = (reason: Reason, values?: Record<string, string | number>) => {
  const message = filledText(reason, TEXTS[reason], values);
  return new ValidationError({ file: [message] }, message);
};

const END = 0x06054b50;
const ENTRY = 0x02014b50;
const LOCAL = 0x04034b50;
const LINK = 0o120000;
const FILE = 0o100000;
const FOLDER = 0o040000;

export interface WidgetFile {
  path: string;
  bytes: Uint8Array;
}

/** A plain relative path of ordinary parts; null for everything else. */
export function widgetPath(name: string): string | null {
  const path = name.normalize("NFC");
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is refused
  if (path.length > 500 || /[\0-\x1f\x7f\\:*?"<>|%#\ufffd]/.test(path)) return null;
  const parts = path.split("/");
  return parts.every((part) => part && part !== "." && part !== ".." && !/[. ]$/.test(part))
    ? path
    : null;
}

/** Packages text using the same archive format and limits as a widget upload. */
export function packWidgetText(files: readonly { path: string; content: string }[]): Uint8Array {
  if (files.length > CLIENT_CODE_LIMITS.widgetFiles)
    throw refused("widgetArchiveFiles", { max: CLIENT_CODE_LIMITS.widgetFiles });
  const entries = files.map(({ path, content }) => {
    if (!widgetPath(path)) throw refused("widgetArchiveName", { name: path.slice(0, 100) });
    return { name: path, text: content };
  });
  const size = entries.reduce((total, { text }) => total + Buffer.byteLength(text), 0);
  if (size > CLIENT_CODE_LIMITS.widgetBytes)
    throw refused("widgetArchiveSize", { max: CLIENT_CODE_LIMITS.widgetBytes / 1024 ** 2 });
  const archive = zip(entries, (data) => deflateRawSync(data));
  if (archive.byteLength > CLIENT_CODE_LIMITS.widgetArchiveBytes) {
    const max = CLIENT_CODE_LIMITS.widgetArchiveBytes / 1024 ** 2;
    const message = filledText("widgetArchiveUploadSize", "The archive may be at most {max} MB.", {
      max,
    });
    throw new ValidationError({ files: [message] }, message);
  }
  return archive;
}

/**
 * The files of a widget's zip archive, read in memory. One bad entry refuses the whole archive.
 * What a file unpacks to is bounded by what is really inflated, never by what the archive claims.
 */
export function readWidgetArchive(bytes: Uint8Array): WidgetFile[] {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tooLarge = () =>
    refused("widgetArchiveSize", { max: CLIENT_CODE_LIMITS.widgetBytes / 1024 ** 2 });
  const files: WidgetFile[] = [];
  const seen = new Set<string>();
  let left: number = CLIENT_CODE_LIMITS.widgetBytes;
  try {
    let end = data.length - 22;
    const first = Math.max(0, end - 0xffff);
    while (end >= first && data.readUInt32LE(end) !== END) end--;
    if (end < first) throw refused("widgetArchive");
    let at = data.readUInt32LE(end + 16);
    const entries = data.readUInt16LE(end + 10);
    // Folders have entries too, but not this many.
    if (entries > CLIENT_CODE_LIMITS.widgetFiles * 2)
      throw refused("widgetArchiveFiles", { max: CLIENT_CODE_LIMITS.widgetFiles });
    for (let count = entries; count > 0; count--) {
      if (data.readUInt32LE(at) !== ENTRY) throw refused("widgetArchive");
      const flags = data.readUInt16LE(at + 8);
      const method = data.readUInt16LE(at + 10);
      const size = data.readUInt32LE(at + 20);
      const nameLength = data.readUInt16LE(at + 28);
      const kind = (data.readUInt32LE(at + 38) >>> 16) & 0o170000;
      const local = data.readUInt32LE(at + 42);
      const raw = data.toString("utf8", at + 46, at + 46 + nameLength);
      const shown = raw.slice(0, 100);
      at += 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);

      const path = widgetPath(raw.replace(/\/$/, ""));
      if (!path) throw refused("widgetArchiveName", { name: shown });
      if (kind === LINK || (kind !== 0 && kind !== FILE && kind !== FOLDER))
        throw refused("widgetArchiveLink", { name: shown });
      if (raw.endsWith("/")) continue;
      // What a Mac and Windows add to an archive on their own.
      if (/(^|\/)(__MACOSX\/|\._|\.DS_Store$|Thumbs\.db$)/.test(path)) continue;
      if (flags & 0x2041) throw refused("widgetArchiveEncrypted");
      if (!widgetFileType(path)) throw refused("widgetArchiveType", { name: shown });
      const key = path.toLowerCase();
      if (seen.has(key)) throw refused("widgetArchiveTwice", { name: shown });
      seen.add(key);
      if (files.length === CLIENT_CODE_LIMITS.widgetFiles)
        throw refused("widgetArchiveFiles", { max: CLIENT_CODE_LIMITS.widgetFiles });

      if (data.readUInt32LE(local) !== LOCAL) throw refused("widgetArchive");
      const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
      const packed = data.subarray(start, start + size);
      if (packed.length !== size || (method !== 0 && method !== 8)) throw refused("widgetArchive");
      if (method === 0 && packed.length > left) throw tooLarge();
      const content =
        method === 0
          ? Uint8Array.from(packed)
          : inflateRawSync(packed, { maxOutputLength: Math.max(left, 1) });
      left -= content.length;
      if (left < 0) throw tooLarge();
      files.push({ path, bytes: content });
    }
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    if ((error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") throw tooLarge();
    // A position outside the data, or bytes that do not inflate.
    throw refused("widgetArchive");
  }
  if (!files.length) throw refused("widgetArchive");
  return files;
}
