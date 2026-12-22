import { isRecordDay } from "@crm/core/format";

/**
 * The entry mask of a `date` field and the `YYYY-MM-DD` value the record contract carries
 * (`packages/core/src/records/contract.ts`). The mask follows the date format of the signed-in
 * user (`useDateMask`); without a pattern it is the organization's `DD.MM.YYYY`.
 *
 * Shape mapping never validates the calendar. An impossible day keeps its shape on the way in,
 * so form validation reports it with the format message instead of dropping what the user typed.
 */

const DEFAULT_PATTERN = "dd.MM.yyyy";

/** The mask every `date` control shows; observed in the Contacts create form and the filter panel. */
export const DATE_MASK_PLACEHOLDER = "DD.MM.YYYY";

const CALENDAR_SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `dd`, `MM` and `yyyy` in the order of the pattern. */
function patternOrder(pattern: string): string[] {
  return pattern.match(/dd|MM|yyyy/g) ?? [];
}

/** A complete entry as `YYYY-MM-DD`, or null while the entry is not a full day. */
export function displayDateToCalendarShape(
  value: string,
  pattern: string = DEFAULT_PATTERN,
): string | null {
  const order = patternOrder(pattern);
  // A chosen format accepts any of the usual separators, so that a day typed with dots is never
  // read in another order than the one the screen shows.
  const separator = pattern === DEFAULT_PATTERN ? "\\." : "[./-]";
  const match = new RegExp(
    `^${order.map((token) => `(\\d{${token.length}})`).join(separator)}$`,
  ).exec(value.trim());
  if (!match) return null;
  const part = (token: string) => match[order.indexOf(token) + 1];
  return `${part("yyyy")}-${part("MM")}-${part("dd")}`;
}

/**
 * What a `date` entry writes into the form model: `YYYY-MM-DD` for a full day, the entry itself
 * while it is not a full day, and null once nothing is left.
 *
 * An unfinished entry must not collapse into the same model value as a cleared field: the write
 * would drop a stored day on `Save` while the screen still shows half an entry. Keeping the typed
 * text makes the model say "half an entry", so validation reports it and the write stays blocked;
 * only the calendar shape is accepted by the record contract.
 */
export function displayDateToModelShape(value: string, pattern?: string): string | null {
  if (value.trim() === "") return null;
  return displayDateToCalendarShape(value, pattern) ?? value;
}

/** `YYYY-MM-DD` in the mask's order; anything else is shown as it came in. */
export function calendarShapeToDisplayDate(
  value: string,
  pattern: string = DEFAULT_PATTERN,
): string {
  const match = CALENDAR_SHAPE.exec(value);
  if (!match) return value;
  const [, year = "", month = "", day = ""] = match;
  return pattern.replace("yyyy", year).replace("MM", month).replace("dd", day);
}

/** True when `YYYY-MM-DD` is a day a record accepts: `2024-02-29` yes, `2026-02-30` and `0006-12-31` no. */
export function isCalendarDate(value: string): boolean {
  return isRecordDay(value);
}
