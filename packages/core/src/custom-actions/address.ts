/**
 * Addresses with record fields in them, as custom links and buttons store them. Pure; the
 * settings screens use the same check as the server.
 */
export const ADDRESS_ENCODINGS = [
  "UTF-8",
  "UTF-16",
  "ISO-8859-1",
  "ISO-8859-9",
  "GB2312",
  "Big5",
  "Shift_JIS",
] as const;
export type AddressEncoding = (typeof ADDRESS_ENCODINGS)[number];

export const MAX_ADDRESS_TEMPLATE = 3000;
/** Longest address that is opened; servers refuse longer ones anyway. */
export const MAX_OPENED_ADDRESS = 8000;

export type AddressField = { module: string; field: string };
type Part = string | AddressField;

const FIELD = /\$\{([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z][A-Za-z0-9_]*)\}/g;

function split(template: string): Part[] {
  const parts: Part[] = [];
  let end = 0;
  for (const match of template.matchAll(FIELD)) {
    if (match.index > end) parts.push(template.slice(end, match.index));
    parts.push({ module: match[1] ?? "", field: match[2] ?? "" });
    end = match.index + match[0].length;
  }
  if (end < template.length) parts.push(template.slice(end));
  return parts;
}

export const addressFields = (template: string): AddressField[] =>
  split(template).filter((part) => typeof part !== "string");

/** Why an address is refused: the end of a message key, `address<Problem>`. */
export type AddressProblem = "Scheme" | "Host" | "Invalid" | "Empty" | "Value" | "Single" | "Long";

/** Where a value lands. `start`: the value is the address itself; `host`: a part of the host. */
type Place = "start" | "wholeHost" | "host" | "path" | "query" | "recipient" | "number";
type Placed = { text: string; host: boolean } | (AddressField & { place: Place });

const AUTHORITY_END = /[/?#\\]/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: browsers drop them inside an address.
const CONTROL = /[\u0000-\u001f\u007f]+/g;
const DOMAIN = /^[\p{L}\d-]+(?:\.[\p{L}\d-]+)+(?:[/?#]|$)/u;

/**
 * Finds the place of every field, or says why the address may not be stored. The host is never
 * completed by a value: `https://example.com${Leads.City}` could lead anywhere.
 */
function place(template: string): Placed[] | AddressProblem {
  const parts = split(template);
  const [first, second] = parts;
  if (first === undefined) return "Empty";
  const placed: Placed[] = [];
  let zone: "path" | "query" | "recipient" | "number" = "path";
  let rest: Part[];

  if (typeof first !== "string") {
    if (second !== undefined && (typeof second !== "string" || !/^[/?#]/.test(second)))
      return "Host";
    placed.push({ ...first, place: "start" });
    rest = parts.slice(1);
  } else {
    const scheme = /^(?:https?:\/\/|mailto:|tel:)/i.exec(first)?.[0].toLowerCase();
    if (!scheme) return "Scheme";
    placed.push({ text: scheme, host: true });
    rest = [first.slice(scheme.length), ...parts.slice(1)].filter((part) => part !== "");
    if (scheme === "mailto:") zone = "recipient";
    else if (scheme === "tel:") zone = "number";
    else {
      const host: Part[] = [];
      while (rest.length) {
        const part = rest.shift() as Part;
        if (typeof part !== "string") {
          host.push(part);
          continue;
        }
        const end = part.search(AUTHORITY_END);
        if (end < 0) {
          host.push(part);
          continue;
        }
        if (end > 0) host.push(part.slice(0, end));
        rest.unshift(part.slice(end));
        break;
      }
      const tail = host.at(-1);
      if (tail === undefined) return "Invalid";
      if (host.some((part) => typeof part === "string" && part.includes("@"))) return "Host";
      const whole = host.length === 1;
      if (!whole && (typeof tail !== "string" || !tail.includes("."))) return "Host";
      for (const part of host)
        placed.push(
          typeof part === "string"
            ? { text: part, host: true }
            : { ...part, place: whole ? "wholeHost" : "host" },
        );
    }
  }
  for (const part of rest) {
    if (typeof part !== "string") {
      placed.push({ ...part, place: zone });
      continue;
    }
    placed.push({ text: part, host: false });
    if (/[?#]/.test(part)) zone = "query";
  }
  return placed;
}

/** The address as it is stored: one line, with `https://` when somebody typed a bare domain. */
export function tidyAddress(template: string): string {
  const line = template.replace(CONTROL, "").trim();
  return DOMAIN.test(line) ? `https://${line}` : line;
}

/** Null when a tidied address may be stored. */
export function addressProblem(template: string): AddressProblem | null {
  const placed = place(template);
  if (typeof placed === "string") return placed;
  const [first] = placed;
  if (first && "place" in first) return null;
  const sample = placed.map((part) => ("text" in part ? part.text : "1")).join("");
  return /^(?:mailto|tel):$/i.test(sample) ? "Invalid" : openable(sample).problem;
}

/** Whether the address leads out of the CRM itself: mail and phone programs need no new tab. */
export const opensTab = (template: string) => !/^(?:mailto|tel):/i.test(template);

type Built = { address: string; problem: null } | { address: null; problem: AddressProblem };
const refused = (problem: AddressProblem): Built => ({ address: null, problem });

/** The last check before an address is handed to a browser, whatever it was made of. */
function openable(text: string): Built {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return refused("Invalid");
  }
  if (!["http:", "https:", "mailto:", "tel:"].includes(url.protocol)) return refused("Scheme");
  const web = url.protocol === "http:" || url.protocol === "https:";
  // `https://bank.example@evil.example` reads like another site.
  if (web && (!url.hostname || url.username || url.password)) return refused("Invalid");
  if (!web && !url.pathname) return refused("Empty");
  if (url.href.length > MAX_OPENED_ADDRESS) return refused("Long");
  return { address: url.href, problem: null };
}

/** An address as people store it: a website often has no `https://`. */
function valueAddress(value: string): string {
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(value)) return `mailto:${value}`;
  return /^[\p{L}\d-]+(?:\.[\p{L}\d-]+)+(?:[:/?#]\S*)?$/u.test(value) ? `https://${value}` : value;
}
const HOST_VALUE = /^[\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?(?:\.[\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?)*$/u;

/**
 * Fills the fields in. `values` answers the texts of a field, one per record; an empty text is a
 * value that is missing or that the reader may not see. Several records share one address, their
 * values separated by commas. `encode` turns text into its percent-encoded form.
 */
export function buildAddress(
  template: string,
  values: (field: AddressField) => readonly string[],
  encode: (text: string, keep?: string) => string,
): Built {
  const placed = place(template);
  if (typeof placed === "string") return refused(placed);
  let text = "";
  for (const [index, part] of placed.entries()) {
    if ("text" in part) {
      // Signs outside ASCII follow the chosen encoding as well; the rest is as it was typed.
      text += part.host
        ? part.text
        : part.text.replace(/[\u0080-\u{10ffff}]+/gu, (signs) => encode(signs));
      continue;
    }
    const all = values(part).map((value) => value.trim());
    if (part.place === "path" || part.place === "query") {
      // A lone `..` would climb to another folder.
      text += all
        .map((value) => (part.place === "path" && /^\.+$/.test(value) ? "" : encode(value)))
        .join(",");
      continue;
    }
    const given = [...new Set(all.filter(Boolean))];
    if (part.place === "recipient") {
      text += given.map((value) => encode(value, "@")).join(",");
      continue;
    }
    const [value, other] = given;
    if (other !== undefined) return refused("Single");
    if (value === undefined) return refused("Empty");
    if (part.place === "number") text += value.replace(/[^\d+*]/g, "");
    else if (part.place === "host") {
      if (!HOST_VALUE.test(value)) return refused("Value");
      text += value;
    } else {
      const next = placed[index + 1];
      const address =
        part.place === "start"
          ? valueAddress(value.replace(CONTROL, ""))
          : value.replace(CONTROL, "").replace(/^https?:\/\//i, "");
      if (part.place === "start" && !/^(?:https?:\/\/|mailto:|tel:)/i.test(address))
        return refused("Scheme");
      text +=
        next && "text" in next && next.text.startsWith("/") ? address.replace(/\/+$/, "") : address;
    }
  }
  return openable(text);
}
