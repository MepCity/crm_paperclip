import { uniqueHeaders } from "./source-table";

export type Charset = "UTF-8" | "ISO-8859-1" | "ISO-8859-9" | "WINDOWS-1254";
/** Column separators a spreadsheet writes: comma, or semicolon and tab where comma is decimal. */
export type CsvDelimiter = "," | ";" | "\t";
export const CSV_DELIMITERS: readonly CsvDelimiter[] = [",", ";", "\t"];

export type CsvErrorCode =
  | "malformed_csv"
  | "empty_file"
  | "no_header"
  | "duplicate_header"
  | "too_many_columns"
  | "too_many_rows"
  | "bad_encoding";

export class CsvError extends Error {
  constructor(
    readonly code: CsvErrorCode,
    readonly line?: number,
  ) {
    super(line === undefined ? code : `${code} (line ${line})`);
    this.name = "CsvError";
  }
}

export const MAX_CONSECUTIVE_BLANK_ROWS = 10;

/** Turkish single-byte files (Excel "CSV" on a Turkish system) decode through the WHATWG labels. */
const SINGLE_BYTE_LABELS: Partial<Record<Charset, string>> = {
  "ISO-8859-9": "iso-8859-9",
  "WINDOWS-1254": "windows-1254",
};

export function decodeText(bytes: Uint8Array, charset: Charset): string {
  let text: string;
  const label = SINGLE_BYTE_LABELS[charset];
  if (label) {
    text = new TextDecoder(label).decode(bytes);
  } else if (charset === "ISO-8859-1") {
    const parts: string[] = [];
    for (let i = 0; i < bytes.length; i += 8192) {
      parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
    }
    text = parts.join("");
  } else {
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      throw new CsvError("bad_encoding");
    }
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

const isBlankRow = (row: string[]) => row.every((c) => c.trim() === "");

/**
 * The separator of the header line: the candidate that occurs most often outside quotes. A tie
 * or a single-column file keeps the comma.
 */
export function detectDelimiter(text: string): CsvDelimiter {
  const counts = new Map<CsvDelimiter, number>(CSV_DELIMITERS.map((d) => [d, 0]));
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === "\n" || ch === "\r")) {
      if ([...counts.values()].some((count) => count > 0)) break;
    } else if (!quoted && counts.has(ch as CsvDelimiter))
      counts.set(ch as CsvDelimiter, (counts.get(ch as CsvDelimiter) ?? 0) + 1);
  }
  let best: CsvDelimiter = ",";
  for (const delimiter of CSV_DELIMITERS)
    if ((counts.get(delimiter) ?? 0) > (counts.get(best) ?? 0)) best = delimiter;
  return best;
}

export function parseCsv(
  bytes: Uint8Array,
  opts: { charset: Charset; maxColumns: number; maxRows: number; delimiter?: CsvDelimiter },
): { headers: string[]; rows: string[][]; delimiter: CsvDelimiter } {
  const text = decodeText(bytes, opts.charset);
  if (text.trim() === "") throw new CsvError("empty_file");
  const sep = opts.delimiter ?? detectDelimiter(text);

  let headers: string[] | null = null;
  const rows: string[][] = [];
  let blankRun = 0;
  let done = false;

  const pushRow = (row: string[], line: number) => {
    if (row.length > opts.maxColumns) throw new CsvError("too_many_columns", line);
    if (isBlankRow(row)) {
      if (headers) {
        blankRun += 1;
        if (blankRun > MAX_CONSECUTIVE_BLANK_ROWS) done = true;
      }
      return;
    }
    blankRun = 0;
    if (!headers) {
      const trimmed = row.map((c) => c.trim());
      if (trimmed.some((c) => c === "")) throw new CsvError("no_header", line);
      headers = uniqueHeaders(trimmed);
      return;
    }
    if (row.length > headers.length) throw new CsvError("malformed_csv", line);
    if (rows.length >= opts.maxRows) throw new CsvError("too_many_rows", line);
    while (row.length < headers.length) row.push("");
    rows.push(row);
  };

  const n = text.length;
  let i = 0;
  let line = 1;
  while (i < n && !done) {
    const startLine = line;
    const row: string[] = [];
    let field = "";
    let rowEnded = false;
    while (!rowEnded) {
      if (text[i] === '"' && field === "") {
        const openLine = line;
        i += 1;
        let closed = false;
        while (i < n) {
          const ch = text[i] as string;
          if (ch === '"') {
            if (text[i + 1] === '"') {
              field += '"';
              i += 2;
              continue;
            }
            closed = true;
            i += 1;
            break;
          }
          if (ch === "\r") {
            if (text[i + 1] === "\n") i += 1;
            line += 1;
            field += "\n";
          } else if (ch === "\n") {
            line += 1;
            field += "\n";
          } else {
            field += ch;
          }
          i += 1;
        }
        if (!closed) throw new CsvError("malformed_csv", openLine);
        const next = text[i];
        if (next !== undefined && next !== sep && next !== "\r" && next !== "\n") {
          throw new CsvError("malformed_csv", line);
        }
      }
      // unquoted remainder (or nothing after a quoted field)
      while (i < n) {
        const ch = text[i] as string;
        if (ch === sep || ch === "\r" || ch === "\n") break;
        field += ch;
        i += 1;
      }
      row.push(field);
      field = "";
      if (i >= n) {
        rowEnded = true;
      } else if (text[i] === sep) {
        i += 1;
        if (i >= n) {
          row.push("");
          rowEnded = true;
        }
      } else {
        if (text[i] === "\r" && text[i + 1] === "\n") i += 1;
        i += 1;
        line += 1;
        rowEnded = true;
      }
    }
    pushRow(row, startLine);
  }

  if (!headers) throw new CsvError("empty_file");
  return { headers, rows, delimiter: sep };
}

const NUMERIC = /^[+-]?\d+(\.\d+)?$/;

export function neutralizeCell(value: string): string {
  if (value === "") return value;
  const first = value[0] as string;
  if ("=+-@\t\r".includes(first) && !NUMERIC.test(value)) return `'${value}`;
  return value;
}

function quoteCell(value: string): string {
  if (/[",;\t\r\n]/.test(value) || value !== value.trim()) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

export function serializeRow(cells: readonly string[]): string {
  return `${cells.map((cell) => quoteCell(neutralizeCell(cell))).join(",")}\r\n`;
}

export function serializeCsv(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  return [headers, ...rows].map(serializeRow).join("");
}

/** As `parseCsv` reads it back, without the guard against formulas: for rows of a person's file. */
export const serializeExactCsv = (
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string => [headers, ...rows].map((row) => `${row.map(quoteCell).join(",")}\r\n`).join("");
