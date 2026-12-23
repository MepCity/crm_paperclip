import ipaddr from "./ip";

type Range = { family: 4 | 6; first: bigint; last: bigint };

/** One address, a network in CIDR notation, or "first - last"; null for anything else. */
export function parseAddressEntry(entry: string): Range | null {
  const text = entry.trim();
  const dash = text.split(/\s*[-–]\s*/);
  if (dash.length === 2) {
    const [first, last] = dash.map((part) => ipaddr(part));
    if (!first || !last || first.family !== last.family || first.value > last.value) return null;
    return { family: first.family, first: first.value, last: last.value };
  }
  const [address, bits, ...rest] = text.split("/");
  const parsed = ipaddr(address ?? "");
  if (!parsed || rest.length) return null;
  const { family, value } = parsed;
  if (bits === undefined) return { family, first: value, last: value };
  const width = family === 4 ? 32 : 128;
  if (!/^\d{1,3}$/.test(bits) || Number(bits) > width) return null;
  const size = 1n << BigInt(width - Number(bits));
  const first = value - (value % size);
  return { family, first, last: first + size - 1n };
}

/**
 * Whether an entry can be used. A network that covers every address would be no rule at all, and
 * whoever typed it meant something else.
 */
export function isAddressEntry(entry: string): boolean {
  const range = parseAddressEntry(entry);
  if (!range) return false;
  const all = 1n << (range.family === 4 ? 32n : 128n);
  return range.last - range.first + 1n < all;
}

/** An address that is not known is in no list. */
export function isAddressAllowed(address: string | null, entries: readonly string[]): boolean {
  const parsed = address === null ? null : ipaddr(address);
  if (!parsed) return false;
  return entries.some((entry) => {
    const range = parseAddressEntry(entry);
    return (
      range !== null &&
      range.family === parsed.family &&
      parsed.value >= range.first &&
      parsed.value <= range.last
    );
  });
}
