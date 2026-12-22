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

/** Null in every place where the person follows the organization. */
export type PersonalFormat = {
  datePattern: DatePattern | null;
  clock: 12 | 24 | null;
  numberFormat: NumberFormatId | null;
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
