import { AppError } from "../errors";
import { turnTaker } from "../turns";
import type { SourceTable } from "./source-table";

/** What a card can say, with the fields that take it; the first one the module has is used. */
const PARTS = {
  prefix: ["Salutation"],
  first: ["First_Name"],
  last: ["Last_Name"],
  company: ["Company", "Account_Name"],
  department: ["Department"],
  title: ["Designation", "Title"],
  email: ["Email"],
  email2: ["Secondary_Email"],
  phone: ["Phone"],
  mobile: ["Mobile"],
  home: ["Home_Phone"],
  other: ["Other_Phone"],
  fax: ["Fax"],
  website: ["Website"],
  birthday: ["Date_of_Birth"],
  street: ["Street", "Mailing_Street"],
  city: ["City", "Mailing_City"],
  state: ["State", "Mailing_State"],
  zip: ["Zip_Code", "Mailing_Zip"],
  country: ["Country", "Mailing_Country"],
  street2: ["Other_Street"],
  city2: ["Other_City"],
  state2: ["Other_State"],
  zip2: ["Other_Zip"],
  country2: ["Other_Country"],
  note: ["Description"],
} as const;
type Part = keyof typeof PARTS;
/** Shown for a part the module has no field for: the name it has in the card. */
const CARD_NAMES: Partial<Record<Part, string>> = {
  department: "ORG 2",
  home: "TEL HOME",
  other: "TEL 2",
  website: "URL",
  birthday: "BDAY",
  street2: "ADR 2",
  city2: "ADR 2 CITY",
  state2: "ADR 2 REGION",
  zip2: "ADR 2 CODE",
  country2: "ADR 2 COUNTRY",
};
const ADDRESS = ["street", "city", "state", "zip", "country"] as const;

interface Line {
  name: string;
  types: ReadonlySet<string>;
  value: string;
}

const damaged = () => new AppError("malformed_vcf", "The contact file cannot be read.");

function quotedPrintable(value: string, charset: string | undefined): string {
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  for (let at = 0; at < value.length; at++) {
    const hex = value[at] === "=" ? value.slice(at + 1, at + 3) : "";
    if (/^[0-9a-f]{2}$/i.test(hex)) {
      bytes.push(Number.parseInt(hex, 16));
      at += 2;
    } else {
      const point = value.codePointAt(at) ?? 0;
      bytes.push(...encoder.encode(String.fromCodePoint(point)));
      if (point > 0xffff) at++;
    }
  }
  try {
    return new TextDecoder(charset || "utf-8").decode(Uint8Array.from(bytes));
  } catch {
    // The card names an encoding nobody knows.
    return new TextDecoder().decode(Uint8Array.from(bytes));
  }
}

/** Splits at a sign that is not escaped, and takes the escapes away. */
function split(value: string, sign: ";" | ","): string[] {
  const parts: string[] = [];
  let part = "";
  for (let at = 0; at < value.length; at++) {
    const char = value[at] as string;
    if (char === "\\" && at + 1 < value.length) part += `\\${value[++at]}`;
    else if (char === sign) {
      parts.push(part);
      part = "";
    } else part += char;
  }
  return [...parts, part];
}
const plain = (value: string) =>
  value.replace(/\\(.)/g, (_, char: string) => (/n/i.test(char) ? "\n" : char)).trim();

function lineOf(text: string): Line | undefined {
  // Parameter values may be quoted and hold a colon.
  const match = /^([^:;]+)((?:;(?:"[^"]*"|[^":])*)?):(.*)$/s.exec(text);
  if (!match) return undefined;
  const types = new Set<string>();
  let encoding = "";
  let charset: string | undefined;
  for (const parameter of (match[2] ?? "").split(";").slice(1)) {
    const equals = parameter.indexOf("=");
    const key = equals < 0 ? "TYPE" : parameter.slice(0, equals).trim().toUpperCase();
    const value = parameter.slice(equals + 1).replaceAll('"', "");
    if (key === "ENCODING") encoding = value.toUpperCase();
    else if (key === "CHARSET") charset = value.trim();
    else if (key === "TYPE")
      for (const type of value.split(",")) types.add(type.trim().toUpperCase());
    else if (key === "PREF") types.add("PREF");
  }
  if (types.has("QUOTED-PRINTABLE")) encoding = "QUOTED-PRINTABLE";
  // "item1.TEL": the group only ties a label to a line.
  const name = (match[1] ?? "").split(".").pop()?.trim().toUpperCase() ?? "";
  const value = match[3] ?? "";
  return {
    name,
    types,
    value: encoding === "QUOTED-PRINTABLE" ? quotedPrintable(value, charset) : value,
  };
}

/** The preferred line first; the others stay in the order of the card. */
const preferred = (lines: readonly Line[]) =>
  [...lines].sort((a, b) => Number(b.types.has("PREF")) - Number(a.types.has("PREF")));

function birthday(value: string): string {
  const match = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(value.trim());
  return match ? `${match[1]}-${match[2]}-${match[3]}` : value.trim();
}

function cardOf(lines: readonly Line[]): Partial<Record<Part, string>> {
  const all = (name: string) => preferred(lines.filter((line) => line.name === name));
  const text = (name: string) => plain(all(name)[0]?.value ?? "");
  const card: Partial<Record<Part, string>> = {};
  const name = split(all("N")[0]?.value ?? "", ";").map(plain);
  const [company = "", department = ""] = split(all("ORG")[0]?.value ?? "", ";").map(plain);
  card.company = company;
  card.department = department;
  card.last = name[0] ?? "";
  card.first = [name[1], name[2]].filter(Boolean).join(" ");
  card.prefix = name[3] ?? "";
  if (!card.last) {
    // A record needs a last name: what the card is called has one, or stands for it.
    const words = (card.first || text("FN") || text("NICKNAME") || company).split(/\s+/);
    card.last = words.pop() ?? "";
    card.first = words.join(" ");
  }
  card.title = text("TITLE") || text("ROLE");
  card.website = text("URL");
  card.birthday = birthday(text("BDAY"));
  card.note = text("NOTE");
  [card.email, card.email2] = all("EMAIL").map(({ value }) =>
    plain(value).replace(/^mailto:/i, ""),
  );
  for (const { types, value } of all("TEL")) {
    const number = plain(value).replace(/^tel:/i, "");
    if (types.has("PAGER") || !number) continue;
    const place: Part = types.has("FAX")
      ? "fax"
      : types.has("CELL") || types.has("IPHONE")
        ? "mobile"
        : types.has("HOME")
          ? "home"
          : "phone";
    if (!card[place]) card[place] = number;
    else if (place !== "fax" && !card.other) card.other = number;
  }
  const addresses = all("ADR").sort(
    (a, b) => Number(b.types.has("WORK")) - Number(a.types.has("WORK")),
  );
  for (const [index, suffix] of ["", "2"].entries()) {
    const parts = split(addresses[index]?.value ?? "", ";").map(plain);
    // Post box, addition and street are one field here.
    const values = [[parts[2], parts[1], parts[0]].filter(Boolean).join(", "), ...parts.slice(3)];
    for (const [at, part] of ADDRESS.entries()) card[`${part}${suffix}` as Part] = values[at] ?? "";
  }
  return card;
}

/**
 * The people of a vCard file (versions 2.1 to 4.0), one row for each, with the fields their
 * columns belong to. Pictures, sounds and keys are left out.
 */
export async function readVcf(
  text: string,
  limits: { maxRows: number },
  fields: readonly { apiName: string; label: string }[],
): Promise<SourceTable & { mapping: (string | null)[] }> {
  const turn = turnTaker();
  const cards: Partial<Record<Part, string>>[] = [];
  let lines: Line[] | null = null;
  /** The pieces of the line that is being read; joined once, however many there are. */
  let current: string[] = [];
  let quoted = false;
  const finish = () => {
    const line = lineOf(current.join(""));
    current = [];
    if (!line) return;
    const what = plain(line.value).toUpperCase();
    if (line.name === "BEGIN" && what === "VCARD") lines = [];
    else if (line.name === "END" && what === "VCARD") {
      if (!lines) throw damaged();
      if (cards.length >= limits.maxRows) throw new AppError("too_many_rows", "Too many cards.");
      cards.push(cardOf(lines));
      lines = null;
    } else lines?.push(line);
  };
  // Neither these nor what follows them is wanted, and a picture can be a megabyte.
  const skipped = /^(?:[\w-]+\.)?(?:PHOTO|LOGO|SOUND|KEY)[;:]/i;
  let skipping = false;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const wait = turn();
    if (wait) await wait;
    // Version 2.1 goes on after a "=" at the end of a quoted-printable line.
    const last = current.at(-1);
    if (quoted && last?.endsWith("=")) {
      current[current.length - 1] = last.slice(0, -1);
      current.push(raw);
      continue;
    }
    if (/^[ \t]/.test(raw)) {
      if (!skipping) current.push(raw.slice(1));
      continue;
    }
    // Pictures of version 2.1 end with an empty line instead of being indented.
    if (skipping && raw && !/^[\w.-]+[;:]/.test(raw)) continue;
    finish();
    skipping = skipped.test(raw);
    if (!skipping) current = [raw];
    quoted = /;(?:ENCODING=)?QUOTED-PRINTABLE[;:]/i.test(raw);
  }
  finish();
  if (!cards.length) throw lines ? damaged() : new AppError("empty_file", "No contacts.");

  const known = new Map(fields.map((field) => [field.apiName, field.label]));
  // Where a module has one number only, the number at home is better than none.
  if (!known.has("Home_Phone"))
    for (const card of cards)
      if (card.home && !card.phone) {
        card.phone = card.home;
        delete card.home;
      }
  const columns = (Object.keys(PARTS) as Part[])
    .filter((part) => cards.some((card) => card[part]))
    .map((part) => {
      const field = PARTS[part].find((name) => known.has(name)) ?? null;
      const label = field === null ? (CARD_NAMES[part] ?? part.toUpperCase()) : known.get(field);
      return { part, field, header: label as string };
    });
  return {
    headers: columns.map(({ header }) => header),
    rows: cards.map((card) => columns.map(({ part }) => card[part] ?? "")),
    // There is no header line: the first card is number one.
    lines: cards.map((_, index) => index + 1),
    mapping: columns.map(({ field }) => field),
  };
}
