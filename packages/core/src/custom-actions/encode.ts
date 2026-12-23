import type { AddressEncoding } from "./address";

/** Signs an address may carry as they are, in every encoding. */
const PLAIN = /^[A-Za-z0-9\-._~]$/;
const percent = (bytes: Iterable<number>) =>
  [...bytes].map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, "0")}`).join("");

const LABELS = {
  "ISO-8859-1": "iso-8859-1",
  "ISO-8859-9": "iso-8859-9",
  GB2312: "gb2312",
  Big5: "big5",
  Shift_JIS: "shift_jis",
} as const;
const tables = new Map<keyof typeof LABELS, ReadonlyMap<string, readonly number[]>>();

/** The runtime only decodes these encodings, so the way back is read off its decoder once. */
function table(encoding: keyof typeof LABELS): ReadonlyMap<string, readonly number[]> {
  const known = tables.get(encoding);
  if (known) return known;
  const decoder = new TextDecoder(LABELS[encoding], { fatal: true });
  const signs = new Map<string, readonly number[]>();
  const add = (...bytes: number[]): boolean => {
    try {
      const sign = decoder.decode(Uint8Array.from(bytes));
      if ([...sign].length !== 1) return false;
      if (!signs.has(sign)) signs.set(sign, bytes);
      return true;
    } catch {
      return false;
    }
  };
  const single = encoding.startsWith("ISO");
  // Below 0xA0 these two define no printable sign.
  for (let lead = single ? 0xa0 : 0x80; lead <= 0xff; lead += 1)
    if (!add(lead) && !single) for (let trail = 0x40; trail <= 0xfe; trail += 1) add(lead, trail);
  tables.set(encoding, signs);
  return signs;
}

function bytesOf(sign: string, encoding: AddressEncoding): readonly number[] {
  if (encoding === "UTF-8") return [...new TextEncoder().encode(sign)];
  if (encoding === "UTF-16")
    return [...Array(sign.length).keys()].flatMap((index) => {
      const unit = sign.charCodeAt(index);
      return [unit >> 8, unit & 0xff];
    });
  const code = sign.codePointAt(0) ?? 0;
  // A sign the encoding does not have becomes a question mark.
  return code < 0x80 ? [code] : (table(encoding).get(sign) ?? [0x3f]);
}

/** Percent-encodes a value for an address; `keep` names further signs that stay readable. */
export const addressEncoder =
  (encoding: AddressEncoding) =>
  (text: string, keep = ""): string =>
    [...text]
      .map((sign) =>
        PLAIN.test(sign) || keep.includes(sign) ? sign : percent(bytesOf(sign, encoding)),
      )
      .join("");
