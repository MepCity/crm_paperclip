import { type FormatOptions, formatDate, formatDateTime, formatNumberInput } from "../format";
import { formatKind } from "./mapping";
import { DATE_CELL, NUMBER_CELL } from "./source-table";

const showsTime = (text: string) => text.length > 10;

/**
 * What an import into a field of `type` reads of a cell, in the person's notation: every digit of
 * a number, with their decimal sign unless the field is for text, which takes it as it stands.
 */
export function shownCell(text: string, kind: number, usual: FormatOptions, type?: string): string {
  if (kind === NUMBER_CELL)
    return /^-?\d+$/.test(text) || (type && formatKind(type) !== "number")
      ? text
      : formatNumberInput(Number(text), usual);
  if (kind !== DATE_CELL) return text;
  const utc = { ...usual, timeZone: "UTC" };
  return showsTime(text) ? formatDateTime(`${text}Z`, utc) : formatDate(text, utc);
}
