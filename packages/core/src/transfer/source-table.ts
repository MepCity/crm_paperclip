/** What a cell of a source file is; a CSV file has text only. */
export const TEXT_CELL = 0;
/** A number in plain notation: `-1234.5`. */
export const NUMBER_CELL = 1;
/** `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm:ss`, the wall clock of whoever imports it. */
export const DATE_CELL = 2;

/** The rows of an uploaded file, whatever its kind. */
export interface SourceTable {
  headers: string[];
  rows: string[][];
  /** One byte for each cell of a row; absent when every cell is text. */
  kinds?: Uint8Array[];
  /** Where each row stands in the file; absent when they follow the header line one by one. */
  lines?: number[];
}

export const lineOf = (table: Pick<SourceTable, "lines">, index: number): number =>
  table.lines?.[index] ?? index + 2;

/** Ends each reason why a row was not taken. It shows nowhere, and nobody types it. */
export const REASON_END = "\u2063";
/** Whether the last column holds such reasons and nothing else, whatever it is called. */
export function hasReasons({ headers, rows }: SourceTable): boolean {
  const texts = rows.map((row) => row[headers.length - 1]).filter(Boolean);
  return texts.length > 0 && texts.every((text) => text?.endsWith(REASON_END));
}

/** Repeated names (the reference CRM repeats some) get " (2)", " (3)", ... */
export function uniqueHeaders(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    let candidate = name;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${name} (${n})`;
    used.add(candidate.toLowerCase());
    return candidate;
  });
}
