import type { FormatOptions } from "./index";

/**
 * Reading and writing typed numbers. Every screen that accepts a number goes through here, so the
 * same text means the same number everywhere.
 */

export type NumberSeparators = { decimal: string; group: string };

type SeparatorOptions = Pick<
  FormatOptions,
  "locale" | "decimalSeparator" | "groupSeparator" | "currencySymbols"
>;

export type ParsedNumber =
  | { kind: "empty" }
  | { kind: "number"; value: number }
  /** `precision`: a readable number with more decimals than the field keeps. */
  | { kind: "invalid"; reason: "malformed" | "precision" };

const samples = new Map<FormatOptions["locale"], Intl.NumberFormatPart[]>();

/** The separators typed numbers use: the organization's, else the locale's. */
export function numberSeparators(options: SeparatorOptions): NumberSeparators {
  let parts = samples.get(options.locale);
  if (!parts) {
    parts = new Intl.NumberFormat(options.locale).formatToParts(1234567.5);
    samples.set(options.locale, parts);
  }
  const pick = (type: string, fallback: string) =>
    parts.find((part) => part.type === type)?.value ?? fallback;
  const decimal = options.decimalSeparator ?? pick("decimal", ".");
  const group = options.groupSeparator ?? pick("group", ",");
  return { decimal, group };
}

const escapePattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SPACES = /[\s\u00a0\u202f]/g;

/** Digits, an optional `.` and more digits: the only shape handed to `Number`. */
const PLAIN = /^(?:\d+(?:\.\d*)?|\.\d+)$/;

/**
 * Reads what a person typed or pasted.
 *
 * - The organization's own notation comes first: with `,` for decimals and `.` for groups,
 *   `2.500` is 2500, `2.500,50` is 2500.5 and `12,5` is 12.5.
 * - The group sign used once where it cannot be grouping (`12.5`, `1234.56`, `0.125`) has only one
 *   other reading, a decimal sign, and is read as that.
 * - Anything else (`1.23.4`, `1.23,4`, `abc`) is `invalid`. It is never turned into a number by
 *   dropping characters.
 */
export function parseNumberInput(
  text: string,
  options: SeparatorOptions,
  limits: { maximumFractionDigits?: number } = {},
): ParsedNumber {
  let body = text.trim();
  if (body === "") return { kind: "empty" };
  const malformed = { kind: "invalid", reason: "malformed" } as const;

  for (const symbol of [...Object.values(options.currencySymbols ?? {}), "₺"]) {
    if (symbol && body.startsWith(symbol)) body = body.slice(symbol.length).trim();
    else if (symbol && body.endsWith(symbol)) body = body.slice(0, -symbol.length).trim();
  }
  const sign = /^[-\u2212+]/.exec(body)?.[0];
  if (sign) body = body.slice(1).trim();

  const separators = numberSeparators(options);
  const { decimal } = separators;
  // A space that groups digits is typed as any kind of space; elsewhere spaces are an error.
  const spaceGroup = separators.group.replace(SPACES, "") === "";
  const group = spaceGroup ? " " : separators.group;
  if (spaceGroup) body = body.replace(SPACES, " ");

  const g = escapePattern(group);
  const pieces = body.split(decimal);
  if (pieces.length > 2) return malformed;
  const [whole = "", fraction] = pieces;
  // Real grouping: 1–3 digits without a leading zero, then groups of exactly three.
  const grouped = new RegExp(`^[1-9]\\d{0,2}(?:${g}\\d{3})+$`).test(whole);

  let plain: string;
  if (grouped) plain = whole.split(group).join("");
  else if (fraction === undefined && !spaceGroup && whole.split(group).length === 2)
    plain = whole.replace(group, ".");
  else plain = whole;
  if (fraction !== undefined) {
    if (!/^\d*$/.test(plain) || !/^\d*$/.test(fraction)) return malformed;
    plain = `${plain}.${fraction}`;
  }
  if (!PLAIN.test(plain)) return malformed;

  const value = Number(plain);
  if (!Number.isFinite(value)) return malformed;
  const digits = (plain.split(".")[1] ?? "").replace(/0+$/, "").length;
  if (limits.maximumFractionDigits !== undefined && digits > limits.maximumFractionDigits)
    return { kind: "invalid", reason: "precision" };
  return { kind: "number", value: value === 0 ? 0 : sign && sign !== "+" ? -value : value };
}

const PLAIN_NUMBER = new Intl.NumberFormat("en-US", {
  useGrouping: false,
  maximumFractionDigits: 20,
});

/**
 * The text an input shows for a stored number: the organization's decimal sign, no grouping and
 * no rounding, so `parseNumberInput` always gives the same number back.
 */
export function formatNumberInput(
  value: number | null | undefined,
  options: SeparatorOptions,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  const plain = PLAIN_NUMBER.format(value);
  const text = plain.replace(".", numberSeparators(options).decimal);
  return text;
}
