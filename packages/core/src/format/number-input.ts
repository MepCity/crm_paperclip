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
  | { kind: "invalid"; reason: "malformed" | "precision" | "tooLarge" };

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

function decimalParts(text: string) {
  const [mantissa = "", exponent = "0"] = text.toLowerCase().split("e");
  const [whole = "", fraction = ""] = mantissa.replace(/^[-+]/, "").split(".");
  const digits = (whole + fraction).replace(/^0+/, "");
  const coefficient = digits.replace(/0+$/, "");
  return {
    coefficient,
    power: coefficient
      ? Number(exponent) - fraction.length + digits.length - coefficient.length
      : 0,
    negative: coefficient !== "" && mantissa.startsWith("-"),
  };
}

/** Expand a source decimal (and optionally shift it) without first passing through a double. */
export function decimalNotation(text: string, shift = 0): string {
  if (shift === 0 && !/[eE]/.test(text)) return text;
  const { coefficient, power, negative } = decimalParts(text);
  if (!coefficient) return "0";
  const point = coefficient.length + power + shift;
  // Beyond double bounds; avoid expanding unbounded exponents from a file.
  if (point < -324 || point > 309) return `${negative ? "-" : ""}${coefficient}e${power + shift}`;
  const prefix = negative ? "-" : "";
  if (point <= 0) return `${prefix}0.${"0".repeat(-point)}${coefficient}`;
  if (point >= coefficient.length)
    return prefix + coefficient + "0".repeat(point - coefficient.length);
  return `${prefix}${coefficient.slice(0, point)}.${coefficient.slice(point)}`;
}

/** Compare the entered digits with the decimal that the record can actually serialize. */
export function losesNumericDigits(text: string, value: number): boolean {
  if (!Number.isFinite(value)) return true;
  if (text === String(value)) return false;
  const entered = decimalParts(text);
  const stored = decimalParts(String(value));
  return (
    entered.coefficient !== stored.coefficient ||
    entered.power !== stored.power ||
    entered.negative !== stored.negative
  );
}

export function numberExceedsLimits(
  value: number,
  limits: { maximumDigits?: number | undefined; integer?: boolean } = {},
): boolean {
  if (!Number.isFinite(value)) return true;
  if (limits.integer && Number.isInteger(value) && !Number.isSafeInteger(value)) return true;
  // At large magnitudes the shortest decimal can hide the actual integer held by the double.
  if (
    Number.isInteger(value) &&
    !Number.isSafeInteger(value) &&
    losesNumericDigits(String(BigInt(value)), value)
  )
    return true;
  if (limits.maximumDigits === undefined) return false;
  const { coefficient, power } = decimalParts(String(value));
  const digits = Math.max(1, coefficient.length + power) + Math.max(0, -power);
  return digits > limits.maximumDigits;
}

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
  limits: {
    maximumFractionDigits?: number | undefined;
    maximumDigits?: number | undefined;
    integer?: boolean;
    /** A value already stored for this input may exceed today's numeric limits. */
    previous?: number | undefined;
  } = {},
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

  const signed = sign && sign !== "+" ? `-${plain}` : plain;
  const value = Number(signed);
  if (
    losesNumericDigits(signed, value) ||
    (value !== limits.previous && numberExceedsLimits(value, limits))
  )
    return { kind: "invalid", reason: "tooLarge" };
  const digits = (plain.split(".")[1] ?? "").replace(/0+$/, "").length;
  if (limits.maximumFractionDigits !== undefined && digits > limits.maximumFractionDigits)
    return { kind: "invalid", reason: "precision" };
  return { kind: "number", value: value === 0 ? 0 : value };
}

const PLAIN_NUMBER = new Intl.NumberFormat("en-US", {
  useGrouping: false,
  maximumFractionDigits: 20,
});

const decimalFormats = new Map<number, Intl.NumberFormat>();

/**
 * The text an input shows for a stored number: the organization's decimal sign, no grouping and
 * no rounding, so `parseNumberInput` always gives the same number back.
 */
export function formatNumberInput(
  value: number | null | undefined,
  options: SeparatorOptions,
  maximumFractionDigits?: number,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  let formatter = PLAIN_NUMBER;
  if (maximumFractionDigits !== undefined) {
    const cached = decimalFormats.get(maximumFractionDigits);
    formatter =
      cached ?? new Intl.NumberFormat("en-US", { useGrouping: false, maximumFractionDigits });
    if (!cached) decimalFormats.set(maximumFractionDigits, formatter);
  }
  const plain = formatter.format(value);
  const text = plain.replace(".", numberSeparators(options).decimal);
  return text;
}
