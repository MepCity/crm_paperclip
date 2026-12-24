import { type FormatOptions, parseNumberInput } from "../format";
import { NUMBER_FORMAT_IDS, NUMBER_FORMATS, type NumberFormatId } from "../format/personal";
import {
  type ColumnHint,
  DATE_ORDERS,
  type DateOrder,
  formatKind,
  type ImportedFieldType,
  normalizeKey,
} from "./mapping";
import { DATE_CELL, NUMBER_CELL, type SourceTable } from "./source-table";

/** Month names by their first three letters, which are enough in both languages. */
const MONTHS: Readonly<Record<string, number>> = {
  ...{ jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10 },
  ...{ nov: 11, dec: 12 },
  ...{ oca: 1, sub: 2, nis: 4, haz: 6, tem: 7, agu: 8, eyl: 9, eki: 10, kas: 11, ara: 12 },
};
const DATE =
  /^(\d{1,4}|\p{L}+)\.?[\s./-]+(\d{1,2}|\p{L}+)\.?,?[\s./-]+(\d{1,4})(?:,?[T\s]+(.*\d.*))?$/iu;
const TIME =
  /^(?:(AM|PM|ÖÖ|ÖS)\s*)?(\d{1,2})[:.](\d{2})(?:[:.](\d{2})(?:\.\d+)?)?\s*(AM|PM|ÖÖ|ÖS)?$/iu;

/** A longer text is no date, and would only cost time. */
const MAX_DATE = 60;
const two = (value: number) => String(value).padStart(2, "0");
const month = (text: string) =>
  /^\d+$/.test(text) ? Number(text) : (MONTHS[normalizeKey(text).slice(0, 3)] ?? 0);

/**
 * A date as people write it, in the given order, as `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm:ss`; null
 * when the text is something else. A year with two digits belongs to 1950 to 2049.
 */
export function readDate(text: string, order: DateOrder): string | null {
  // Written with the year first there is only one order.
  if (/^\d{4}-\d{2}-\d{2}(?:$|[T\s])/.test(text)) return text;
  const match = text.length > MAX_DATE ? null : DATE.exec(text.trim());
  if (!match) return null;
  const [, a = "", b = "", c = "", clock] = match;
  const [d, m, y] = order === "dmy" ? [a, b, c] : order === "mdy" ? [b, a, c] : [c, b, a];
  if (!/^\d{1,2}$/.test(d) || !/^(\d{2}|\d{4})$/.test(y)) return null;
  const year = y.length === 4 ? Number(y) : Number(y) + (Number(y) < 50 ? 2000 : 1900);
  const [monthNumber, day] = [month(m), Number(d)];
  const date = new Date(Date.UTC(year, monthNumber - 1, day));
  if (date.getUTCMonth() !== monthNumber - 1 || date.getUTCDate() !== day) return null;
  const written = `${String(year).padStart(4, "0")}-${two(monthNumber)}-${two(day)}`;
  if (!clock) return written;
  const time = TIME.exec(clock.trim());
  if (!time) return null;
  const half = (time[1] ?? time[5])?.toLocaleUpperCase("tr-TR");
  let hour = Number(time[2]);
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half === "PM" || half === "ÖS" ? 12 : 0);
  }
  const [minute, second] = [Number(time[3]), Number(time[4] ?? 0)];
  if (hour > 23 || minute > 59 || second > 59) return null;
  return `${written}T${two(hour)}:${two(minute)}:${two(second)}`;
}

export const numberFormatOf = (id: NumberFormatId): FormatOptions => ({
  locale: "en-US",
  timeZone: "UTC",
  ...NUMBER_FORMATS[id],
});

export const isColumnFormat = (type: string, format: string): boolean => {
  const kind = formatKind(type);
  const known: readonly string[] =
    kind === "date" ? DATE_ORDERS : kind === "number" ? NUMBER_FORMAT_IDS : [];
  return known.includes(format);
};

/** Values of a column that are looked at. */
const SAMPLE = 200;
/** Longest text of a field with a single line. */
const MAX_SHORT = 255;
const WHOLE = /^-?\d{1,9}$/;
/** `YYYY-MM-DD`. */
const DAY_LENGTH = 10;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WEBSITE = /^(https?:\/\/|www\.)\S+$/i;
const PHONE = /^\+?[\d\s()/.-]{7,20}$/;
const WORDS = new Set(["true", "false", "yes", "no", "evet", "hayir"]);

/**
 * What the values of a column look like. `usual` is how the person writes dates and numbers: a
 * format is named only for a column that would be read wrongly without it.
 */
export function columnHint(
  table: SourceTable,
  column: number,
  usual: FormatOptions,
  readsAsIs: (date: string) => boolean,
): ColumnHint {
  // What the file itself says to be a number or a date needs no look at its text.
  const texts: string[] = [];
  let [whole, dates, numbers, times] = [true, 0, 0, 0];
  for (const [index, row] of table.rows.entries()) {
    const text = (row[column] ?? "").trim();
    if (!text) continue;
    const kind = table.kinds?.[index]?.[column];
    if (kind === NUMBER_CELL) {
      numbers++;
      whole &&= WHOLE.test(text);
    } else if (kind === DATE_CELL) {
      dates++;
      if (text.length > DAY_LENGTH) times++;
    } else texts.push(text);
    if (texts.length + numbers + dates >= SAMPLE) break;
  }
  if (numbers && dates) return { type: "text" };
  if (!texts.length) {
    if (dates) return { type: times ? "datetime" : "date" };
    return { type: !numbers ? "text" : whole ? "integer" : "double" };
  }
  const hint = textHint(texts, usual, readsAsIs);
  const kind = formatKind(hint.type);
  if (dates) {
    if (kind !== "date") return { type: "text" };
    return times ? { ...hint, type: "datetime" } : hint;
  }
  if (numbers) {
    if (kind !== "number") return { type: "text" };
    return whole ? hint : { ...hint, type: "double" };
  }
  return hint;
}

function textHint(
  texts: readonly string[],
  usual: FormatOptions,
  readsAsIs: (date: string) => boolean,
): ColumnHint {
  // Neither a date nor an address: the patterns below are for short texts only.
  if (texts.some((text) => text.length > MAX_SHORT || text.includes("\n")))
    return { type: "textarea" };
  const every = (test: (text: string) => boolean) => texts.every(test);

  const written = every((text) => /\d.*[\s./-].*[\s./-].*\d|\d.*[\s./-].*\p{L}/u.test(text));
  if (written) {
    const orders = DATE_ORDERS.filter((order) => every((text) => readDate(text, order) !== null));
    // The person's own order decides between two that both fit.
    const own: DateOrder = usual.datePattern?.startsWith("MM") ? "mdy" : "dmy";
    const order = orders.includes(own) ? own : orders[0];
    if (order) {
      const known = order !== "mdy" && every(readsAsIs);
      const type = every((text) => (readDate(text, order) ?? "").length <= 10)
        ? "date"
        : "datetime";
      return { type, ...(known ? {} : { date: order }) };
    }
    if (every(readsAsIs)) return { type: every((text) => text.length <= 10) ? "date" : "datetime" };
  }
  const type = typeOf(texts);
  // A phone number or a code is not a quantity, but may still go into a field for numbers.
  const reads = (options: FormatOptions) =>
    every((text) => parseNumberInput(text, options).kind === "number");
  if (reads(usual)) {
    const code = every((text) => /^0\d/.test(text) || /^\+/.test(text));
    const whole = every((text) => WHOLE.test(text));
    return {
      type: code ? type : whole ? "integer" : /^\d{10,}$/.test(texts[0] ?? "") ? type : "double",
    };
  }
  const number = NUMBER_FORMAT_IDS.find((id) => reads(numberFormatOf(id)));
  return number ? { type: "double", number } : { type };
}

function typeOf(texts: readonly string[]): ImportedFieldType {
  const every = (test: (text: string) => boolean) => texts.every(test);
  if (every((text) => WORDS.has(normalizeKey(text)))) return "boolean";
  if (every((text) => EMAIL.test(text))) return "email";
  if (every((text) => WEBSITE.test(text))) return "website";
  if (every((text) => PHONE.test(text) && (text.match(/\d/g)?.length ?? 0) >= 7)) return "phone";
  return "text";
}
