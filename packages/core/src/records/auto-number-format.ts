import { zonedDay } from "../format";

/** Format of an auto number the organization added. */
export interface AutoNumberFormat {
  prefix: string;
  start: number;
  suffix: string;
}

/** Date parts a prefix or suffix can carry; other braces stay as typed. */
export const AUTO_NUMBER_TOKENS = ["{DD}", "{MM}", "{YY}", "{YYYY}"] as const;
const TOKEN = /\{(DD|MM|YYYY|YY)\}/g;

function dated(text: string, day: string): string {
  return text.replace(TOKEN, (_, part: string) =>
    part === "DD"
      ? day.slice(8, 10)
      : part === "MM"
        ? day.slice(5, 7)
        : part === "YY"
          ? day.slice(2, 4)
          : day.slice(0, 4),
  );
}

/** A number as records show it. Its date parts are those of `at` in the organization's zone. */
export function autoNumberText(
  { prefix, suffix }: Pick<AutoNumberFormat, "prefix" | "suffix">,
  number: bigint | number | string,
  at: Date,
  timeZone: string,
): string {
  const day = zonedDay(at, timeZone);
  return `${dated(prefix, day)}${number}${dated(suffix, day)}`;
}

const escaped = (text: string) =>
  text
    .split(/(\{(?:DD|MM|YYYY|YY)\})/)
    .map((part) =>
      part === "{YYYY}"
        ? "\\d{4}"
        : /^\{(DD|MM|YY)\}$/.test(part)
          ? "\\d{2}"
          : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("");

/** Reads the number out of a value written in this format; undefined for any other value. */
export function autoNumberReader({
  prefix,
  suffix,
}: Pick<AutoNumberFormat, "prefix" | "suffix">): (value: unknown) => bigint | undefined {
  // Every date part has a fixed width, so the text around the number has one too.
  const pattern = new RegExp(`^${escaped(prefix)}(\\d+)${escaped(suffix)}$`);
  return (value) => {
    const digits = typeof value === "string" ? pattern.exec(value)?.[1] : undefined;
    return digits === undefined ? undefined : BigInt(digits);
  };
}
