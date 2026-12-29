/** Formats a person may choose over the organization's, and the ones a country suggests. */
import type { FormatOptions } from "./index";
import type { DatePattern } from "./organization";

export const DATE_PATTERNS = [
  "dd.MM.yyyy",
  "dd/MM/yyyy",
  "dd-MM-yyyy",
  "MM/dd/yyyy",
  "MM.dd.yyyy",
  "MM-dd-yyyy",
  "yyyy-MM-dd",
  "yyyy/MM/dd",
  "yyyy.MM.dd",
] as const satisfies readonly DatePattern[];

export const NUMBER_FORMATS = {
  "dot-comma": { groupSeparator: ".", decimalSeparator: "," },
  "comma-dot": { groupSeparator: ",", decimalSeparator: "." },
  "space-comma": { groupSeparator: " ", decimalSeparator: "," },
  "apostrophe-dot": { groupSeparator: "'", decimalSeparator: "." },
} as const;

export type NumberFormatId = keyof typeof NUMBER_FORMATS;
export const NUMBER_FORMAT_IDS = Object.keys(NUMBER_FORMATS) as NumberFormatId[];

type NamePart = "salutation" | "first" | "last";

/** The order of the parts of a person's name; the first one applies while nothing is chosen. */
export const NAME_ORDERS = {
  "salutation-first-last": ["salutation", "first", "last"],
  "salutation-last-first": ["salutation", "last", "first"],
  "first-salutation-last": ["first", "salutation", "last"],
  "first-last-salutation": ["first", "last", "salutation"],
  "last-salutation-first": ["last", "salutation", "first"],
  "last-first-salutation": ["last", "first", "salutation"],
} as const satisfies Record<string, readonly NamePart[]>;
export type NameOrder = keyof typeof NAME_ORDERS;
export const NAME_ORDER_IDS = Object.keys(NAME_ORDERS) as NameOrder[];

/** What lists sorted by the full name go by, whatever order the name is shown in. */
export const NAME_SORTS = ["first-last", "last-first"] as const;
export type NameSort = (typeof NAME_SORTS)[number];

export const DISTANCE_UNITS = ["mi", "km"] as const;
export type DistanceUnit = (typeof DISTANCE_UNITS)[number];

export type NameParts = Partial<Record<NamePart, unknown>>;

/** The field that holds the whole name of a person, made of its parts. */
export const PERSON_NAME = "Full_Name";
/** The fields of a record that hold the parts of a person's name. */
export const NAME_PART_FIELDS = {
  salutation: "Salutation",
  first: "First_Name",
  last: "Last_Name",
} as const satisfies Record<NamePart, string>;
export const nameParts = (fields: Readonly<Record<string, unknown>>): NameParts => ({
  salutation: fields[NAME_PART_FIELDS.salutation],
  first: fields[NAME_PART_FIELDS.first],
  last: fields[NAME_PART_FIELDS.last],
});

const joined = (parts: NameParts, order: readonly NamePart[]): string =>
  order
    // The salutation is chosen from a list, whose "-None-" is an empty choice.
    .map((part) => (part === "salutation" && parts[part] === "-None-" ? null : parts[part]))
    .filter((value) => typeof value === "string" && value.length > 0)
    .join(" ");

/** The parts of a name that somebody may read, given the fields they may not. */
export function partsWithout(
  fields: Readonly<Record<string, unknown>>,
  hidden: readonly string[] | ReadonlySet<string>,
): NameParts {
  const names = new Set(hidden);
  return nameParts(
    Object.fromEntries(
      Object.values(NAME_PART_FIELDS).map((name) => [name, names.has(name) ? null : fields[name]]),
    ),
  );
}

export function formatPersonName(parts: NameParts, order?: NameOrder | null): string {
  return joined(parts, NAME_ORDERS[order ?? "salutation-first-last"]);
}

/**
 * A name made of `parts` without its salutation. The parts alone tell what the salutation is:
 * words of the name are never judged, and a name they do not make stays. Several orders can make
 * the same name when two parts are alike, so the order the reader goes by is tried first.
 */
export function withoutSalutation(
  name: string,
  parts: NameParts,
  readerOrder?: NameOrder | null,
): string {
  const order = [...(readerOrder ? [readerOrder] : []), ...NAME_ORDER_IDS].find(
    (id) => formatPersonName(parts, id) === name,
  );
  return (order && formatPersonName({ ...parts, salutation: null }, order)) || name;
}

/** The text a name is sorted by; the salutation never counts. */
export function personNameSortKey(parts: NameParts, sort?: NameSort | null): string {
  return joined(parts, sort === "last-first" ? ["last", "first"] : ["first", "last"]);
}

/** Null in every place where the person follows the organization or the usual choice. */
export type PersonalFormat = {
  datePattern: DatePattern | null;
  clock: 12 | 24 | null;
  numberFormat: NumberFormatId | null;
  nameOrder?: NameOrder | null;
  nameSort?: NameSort | null;
  distanceUnit?: DistanceUnit | null;
};

/** The organization's options with the choices of one person on top. */
export function withPersonalFormat(
  organization: FormatOptions,
  personal: Partial<PersonalFormat> | null | undefined,
): FormatOptions {
  if (!personal) return organization;
  return {
    ...organization,
    ...(personal.datePattern ? { datePattern: personal.datePattern } : {}),
    ...(personal.clock ? { clock: personal.clock } : {}),
    ...(personal.numberFormat ? NUMBER_FORMATS[personal.numberFormat] : {}),
    ...(personal.nameOrder ? { nameOrder: personal.nameOrder } : {}),
  };
}

const COUNTRY_CODES =
  "AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(
    " ",
  );

export function isCountryCode(value: string): boolean {
  return COUNTRY_CODES.includes(value);
}

/** Every country with its name in `language`, sorted by that name. */
export function countryOptions(language: string): { code: string; name: string }[] {
  const names = new Intl.DisplayNames(language, { type: "region" });
  const order = new Intl.Collator(language);
  return COUNTRY_CODES.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) =>
    order.compare(a.name, b.name),
  );
}

/** The formats usual in a country, mapped onto the ones this application offers. */
export function countryFormats(code: string): {
  datePattern: DatePattern;
  clock: 12 | 24;
  numberFormat: NumberFormatId;
} {
  const locale = new Intl.Locale(`und-${code}`).maximize();
  const tag = `${locale.language}-${code}-u-nu-latn-ca-gregory`;
  const parts = new Intl.DateTimeFormat(tag, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(new Date(Date.UTC(2026, 10, 25, 12)));
  const order = parts
    .map((part) => part.type)
    .filter((type) => type === "day" || type === "month" || type === "year")
    .map((type) => (type === "day" ? "dd" : type === "month" ? "MM" : "yyyy"));
  const literal = parts.find((part) => part.type === "literal")?.value.match(/[./-]/)?.[0] ?? ".";
  const wanted = order.join(literal);
  const datePattern =
    DATE_PATTERNS.find((pattern) => pattern === wanted) ??
    DATE_PATTERNS.find((pattern) => pattern.startsWith(order[0] ?? "dd")) ??
    "dd.MM.yyyy";
  const cycle = new Intl.DateTimeFormat(tag, { hour: "numeric" }).resolvedOptions().hourCycle;
  const number = new Intl.NumberFormat(tag, { useGrouping: "always" } as Intl.NumberFormatOptions)
    .formatToParts(1234567.5)
    .reduce<{ group?: string; decimal?: string }>((found, part) => {
      if (part.type === "group") found.group = part.value;
      if (part.type === "decimal") found.decimal = part.value;
      return found;
    }, {});
  const numberFormat: NumberFormatId =
    number.decimal === ","
      ? /\s/.test(number.group ?? "")
        ? "space-comma"
        : "dot-comma"
      : /['’]/.test(number.group ?? "")
        ? "apostrophe-dot"
        : "comma-dot";
  return { datePattern, clock: cycle === "h11" || cycle === "h12" ? 12 : 24, numberFormat };
}
