import { describe, expect, it } from "vitest";
import { testPng } from "./inventory-templates/testing";
import { cleanPicture } from "./picture-clean";

const bytes = (...parts: (string | number[] | Uint8Array)[]) =>
  Buffer.concat(
    parts.map((part) =>
      typeof part === "string" ? Buffer.from(part, "latin1") : Buffer.from(part),
    ),
  );
const cleaned = (picture: Uint8Array) => {
  const result = cleanPicture(picture);
  if (typeof result === "string") throw new Error(result);
  return result;
};
const SECRET = "GPS 41.0082 28.9784";

const pngChunk = (name: string, data: string) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return bytes(length, name, data, [0, 0, 0, 0]);
};
const segment = (marker: number, data: Uint8Array) =>
  bytes([0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 0xff], data);
/** Camera data with the way up and a place. */
const exif = (way: number, little: boolean) => {
  const numbers = little
    ? bytes("II*\0", [8, 0, 0, 0, 1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, way, 0, 0, 0, 0, 0, 0, 0])
    : bytes("MM\0*", [0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, way, 0, 0, 0, 0, 0, 0]);
  return segment(0xe1, bytes("Exif\0\0", numbers, SECRET));
};
const frame = (width: number, height: number) =>
  segment(0xc0, bytes([8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0]));
const jpeg = (extra: Uint8Array, width = 3, height = 2) =>
  bytes(
    [0xff, 0xd8],
    segment(0xe0, bytes("JFIF\0")),
    extra,
    frame(width, height),
    segment(0xda, bytes([1, 1, 0, 0, 63, 0])),
    // An escaped 255 and a restart belong to the pixels.
    [1, 0xff, 0, 2, 0xff, 0xd0, 3, 0xff, 0xd9],
  );
const gif = (extra: Uint8Array, width = 3, height = 2) =>
  bytes(
    "GIF89a",
    [width & 0xff, width >> 8, height & 0xff, height >> 8, 0x80, 0, 0, 0, 0, 0, 255, 255, 255],
    extra,
    [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0, 0x3b],
  );
const riff = (name: string, data: Uint8Array) =>
  bytes(name, [data.length, 0, 0, 0], data, Buffer.alloc(data.length % 2));
const webp = (...chunks: Uint8Array[]) => {
  const body = bytes("WEBP", ...chunks);
  return bytes("RIFF", [body.length & 0xff, body.length >> 8, 0, 0], body);
};
const lossless = riff("VP8L", bytes([0x2f, 2, 0x40, 0, 0, 7]));

describe("a picture that is stored", () => {
  it("keeps its look and loses what it says beside it, whatever the kind", () => {
    const png = Buffer.from(testPng(3, 2));
    const end = png.length - 12;
    const dirty = bytes(
      png.subarray(0, 33),
      pngChunk("tEXt", SECRET),
      pngChunk("eXIf", SECRET),
      png.subarray(33, end),
      pngChunk("iTXt", SECRET),
      png.subarray(end),
      `<script>${SECRET}</script>`,
    );
    expect(cleaned(dirty)).toEqual({ type: "image/png", bytes: png });

    const plain = jpeg(bytes());
    expect(cleaned(plain)).toEqual({ type: "image/jpeg", bytes: plain });
    const extras = bytes(
      exif(1, true),
      segment(0xe1, bytes(`http://ns.adobe.com/xap/1.0/\0${SECRET}`)),
      segment(0xed, bytes(SECRET)),
      segment(0xfe, bytes(SECRET)),
    );
    expect(cleaned(bytes(jpeg(extras), SECRET)).bytes).toEqual(plain);

    const repeats = bytes([0x21, 0xff, 11], "NETSCAPE2.0", [3, 1, 0, 0, 0]);
    const note = bytes([0x21, 0xfe, SECRET.length], SECRET, [0]);
    expect(cleaned(bytes(gif(bytes(note, repeats)), SECRET)).bytes).toEqual(gif(repeats));

    const canvas = (flags: number) => riff("VP8X", bytes([flags, 0, 0, 0, 2, 0, 0, 1, 0, 0]));
    const noted = webp(
      canvas(0x1c),
      lossless,
      riff("EXIF", bytes(SECRET)),
      riff("XMP ", bytes(SECRET)),
    );
    expect(cleaned(bytes(noted, SECRET)).bytes).toEqual(webp(canvas(0x10), lossless));
  });

  it("stays the way up a camera turned it", () => {
    for (const little of [true, false]) {
      const { bytes: turned } = cleaned(jpeg(exif(6, little)));
      expect(turned.includes(SECRET)).toBe(false);
      expect(turned.includes(Buffer.from([1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6]))).toBe(true);
      // Reading it once more finds the same.
      expect(cleaned(turned).bytes).toEqual(turned);
    }
  });

  it("is refused when it only begins like one or would fill the memory", () => {
    const disguised = [
      "<svg xmlns='http://www.w3.org/2000/svg'/>",
      "\x89PNG\r\n\x1a\n<html><script>alert(1)</script></html>",
      "\xff\xd8\xff<html></html>",
      "GIF89a/*<script>*/=1;",
      "RIFF\x10\0\0\0WEBP<svg onload=x>",
    ];
    for (const text of disguised) expect(cleanPicture(bytes(text))).toBe("picture");
    for (const whole of [Buffer.from(testPng()), jpeg(bytes()), gif(bytes()), webp(lossless)])
      expect(cleanPicture(whole.subarray(0, -3))).toBe("picture");
    expect(cleanPicture(testPng(4096, 4096))).toMatchObject({ type: "image/png" });
    expect(cleanPicture(testPng(4097, 4096))).toBe("pixels");
    expect(cleanPicture(testPng(0, 5))).toBe("picture");
    expect(cleanPicture(jpeg(bytes(), 65_000, 65_000))).toBe("pixels");
    expect(cleanPicture(gif(bytes(), 65_000, 65_000))).toBe("pixels");
  });
});
