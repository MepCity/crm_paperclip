import { type PictureType, pictureType } from "./picture-type";

/** A picture that takes no more memory than this when a browser unpacks it. */
export const PICTURE_PIXELS = 4096 * 4096;
interface Parts {
  width: number;
  height: number;
  parts: Buffer[];
}
const latin = (bytes: Buffer, from: number, to: number) => bytes.toString("latin1", from, to);
/** Reading past the end throws, and the file is refused. */
const cut = (bytes: Buffer, from: number, to: number) => {
  if (to < from || to > bytes.length) throw new RangeError("The picture ends too early");
  return bytes.subarray(from, to);
};

/** What decides how the picture looks; texts, times and camera data are left out. */
const PNG_CHUNKS = new Set(
  "IHDR PLTE IDAT IEND tRNS gAMA cHRM sRGB iCCP cICP sBIT bKGD pHYs acTL fcTL fdAT".split(" "),
);
function png(bytes: Buffer): Parts | null {
  const parts = [cut(bytes, 0, 8)];
  if (latin(bytes, 12, 16) !== "IHDR") return null;
  for (let at = 8, data = false; ; ) {
    const end = at + 12 + bytes.readUInt32BE(at);
    const name = latin(bytes, at + 4, at + 8);
    const chunk = cut(bytes, at, end);
    if (PNG_CHUNKS.has(name)) parts.push(chunk);
    if (name === "IDAT") data = true;
    if (name === "IEND")
      return data ? { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), parts } : null;
    at = end;
  }
}

/** Which way up the picture is: the one thing among the camera data that changes its look. */
function orientation(exif: Buffer): number {
  try {
    const tiff = exif.subarray(6);
    const little = latin(tiff, 0, 2) === "II";
    const short = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
    const start = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
    for (let index = 0; index < short(start); index++) {
      const at = start + 2 + index * 12;
      if (short(at) === 0x0112) return short(at + 8);
    }
  } catch {
    // Camera data that cannot be read says nothing.
  }
  return 1;
}
const turned = (value: number) =>
  Buffer.concat([
    Buffer.from([0xff, 0xe1, 0, 34]),
    Buffer.from("Exif\0\0MM\0*\0\0\0\u0008\0\u0001\u0001\u0012\0\u0003\0\0\0\u0001\0", "latin1"),
    Buffer.from([value, 0, 0, 0, 0, 0, 0]),
  ]);
function jpeg(bytes: Buffer): Parts | null {
  const parts = [cut(bytes, 0, 2)];
  let size: { width: number; height: number } | null = null;
  for (let at = 2; ; ) {
    if (bytes.readUInt8(at) !== 0xff) return null;
    const marker = bytes.readUInt8(at + 1);
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xd9) {
      parts.push(cut(bytes, at, at + 2));
      return size && { ...size, parts };
    }
    let end = at + 2 + bytes.readUInt16BE(at + 2);
    const segment = cut(bytes, at, end);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      size = { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
    if (marker === 0xda) {
      // The pixels go on until the next marker that is not one of theirs.
      const within = (code: number) => code === 0 || (code >= 0xd0 && code <= 0xd7);
      while (bytes.readUInt8(end) !== 0xff || within(bytes.readUInt8(end + 1))) end += 1;
      parts.push(cut(bytes, at, end));
    } else if (marker === 0xe1 && latin(segment, 4, 10) === "Exif\0\0") {
      const value = orientation(segment.subarray(4));
      if (value > 1 && value <= 8) parts.push(turned(value));
    } else if (
      // Of the additions only those about colours.
      marker === 0xe0 ||
      marker === 0xee ||
      (marker === 0xe2 && latin(segment, 4, 15) === "ICC_PROFILE") ||
      !((marker >= 0xe1 && marker <= 0xef) || marker === 0xfe)
    )
      parts.push(segment);
    at = end;
  }
}

function gif(bytes: Buffer): Parts | null {
  const colours = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  /** After the blocks of data that begin here. */
  const skip = (from: number) => {
    let at = from;
    while (bytes.readUInt8(at)) at += 1 + bytes.readUInt8(at);
    return at + 1;
  };
  let at = 13 + colours(bytes.readUInt8(10));
  const parts = [cut(bytes, 0, at)];
  for (let frames = 0; ; ) {
    const kind = bytes.readUInt8(at);
    if (kind === 0x3b) {
      parts.push(cut(bytes, at, at + 1));
      return frames ? { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8), parts } : null;
    }
    let end: number;
    let keep = true;
    if (kind === 0x2c) {
      frames += 1;
      end = skip(at + 11 + colours(bytes.readUInt8(at + 9)));
    } else if (kind === 0x21) {
      const label = bytes.readUInt8(at + 1);
      // Times of the frames, and how often they repeat.
      keep =
        label === 0xf9 ||
        (label === 0xff && ["NETSCAPE2.0", "ANIMEXTS1.0"].includes(latin(bytes, at + 3, at + 14)));
      end = skip(at + 2);
    } else return null;
    if (keep) parts.push(cut(bytes, at, end));
    at = end;
  }
}

function webp(bytes: Buffer): Parts | null {
  const parts: Buffer[] = [];
  let size: { width: number; height: number } | null = null;
  const last = Math.min(bytes.length, 8 + bytes.readUInt32LE(4));
  let pixels = false;
  for (let at = 12; at < last; ) {
    const name = latin(bytes, at, at + 4);
    const length = bytes.readUInt32LE(at + 4);
    const chunk = Buffer.from(cut(bytes, at, at + 8 + length));
    if (name === "VP8X") {
      // Bits that announce camera data and texts.
      chunk.writeUInt8(chunk.readUInt8(8) & ~0x0c, 8);
      size = { width: chunk.readUIntLE(12, 3) + 1, height: chunk.readUIntLE(15, 3) + 1 };
    } else if (name === "VP8 ")
      size ??= {
        width: chunk.readUInt16LE(14) & 0x3fff,
        height: chunk.readUInt16LE(16) & 0x3fff,
      };
    else if (name === "VP8L") {
      const bits = chunk.readUInt32LE(9);
      size ??= { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    pixels ||= ["VP8 ", "VP8L", "ANMF"].includes(name);
    if (["VP8X", "VP8 ", "VP8L", "ALPH", "ANIM", "ANMF", "ICCP"].includes(name))
      parts.push(chunk, Buffer.alloc(length % 2));
    at += 8 + length + (length % 2);
  }
  const head = Buffer.from("RIFF\0\0\0\0WEBP", "latin1");
  head.writeUInt32LE(4 + parts.reduce((sum, part) => sum + part.length, 0), 4);
  return size && pixels ? { ...size, parts: [head, ...parts] } : null;
}

const READERS = { "image/png": png, "image/jpeg": jpeg, "image/gif": gif, "image/webp": webp };

/**
 * The picture without what it says beside itself: where and with what it was taken, by whom, and
 * anything hidden behind its end. `picture` when it is none, `pixels` when it would be too large
 * on a screen, however small the file is.
 */
export function cleanPicture(
  content: Uint8Array,
): { type: PictureType; bytes: Buffer } | "picture" | "pixels" {
  const type = pictureType(content);
  if (!type) return "picture";
  const bytes = Buffer.from(content.buffer, content.byteOffset, content.byteLength);
  let read: Parts | null = null;
  try {
    read = READERS[type](bytes);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  if (!read?.width || !read.height) return "picture";
  if (read.width * read.height > PICTURE_PIXELS) return "pixels";
  return { type, bytes: Buffer.concat(read.parts) };
}
