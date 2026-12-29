import { DATE_CELL, NUMBER_CELL } from "./source-table";

/** A small spreadsheet writer: one sheet, typed cells, no formulas. Runs in browser and server. */

export type XlsxCell =
  | null
  | string
  | number
  | boolean
  /** `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm:ss`, already in the time zone it should show. */
  | { date: string }
  /** Its digits as they are; a JavaScript number does not hold all of them. */
  | { number: string };
export interface XlsxRow {
  cells: readonly XlsxCell[];
  bold?: boolean;
}

/** The cell that `readXlsx` reads as this text and kind. */
export const sourceCell = (text: string, kind?: number): XlsxCell =>
  kind === NUMBER_CELL ? { number: text } : kind === DATE_CELL ? { date: text } : text;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Stores UTF-8 files in a ZIP, optionally using raw deflate for entries that compress. */
export function zip(
  files: readonly { name: string; text: string }[],
  deflate?: (input: Uint8Array) => Uint8Array,
): Uint8Array {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  const header = (size: number, write: (view: DataView) => void) => {
    const bytes = new Uint8Array(size);
    write(new DataView(bytes.buffer));
    return bytes;
  };
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = encoder.encode(file.text);
    const smaller = deflate?.(data);
    const compressed = smaller && smaller.length < data.length;
    const body = compressed ? smaller : data;
    const crc = crc32(data);
    /** Version, flags, method, time, date (1980-01-01), checksum and sizes. */
    const common = (view: DataView, at: number) => {
      view.setUint16(at, 20, true);
      view.setUint16(at + 2, 0x0800, true);
      view.setUint16(at + 4, compressed ? 8 : 0, true);
      view.setUint16(at + 8, 0x21, true);
      view.setUint32(at + 10, crc, true);
      view.setUint32(at + 14, body.length, true);
      view.setUint32(at + 18, data.length, true);
      view.setUint16(at + 22, name.length, true);
    };
    const local = header(30, (view) => {
      view.setUint32(0, 0x04034b50, true);
      common(view, 4);
    });
    parts.push(local, name, body);
    directory.push(
      header(46, (view) => {
        view.setUint32(0, 0x02014b50, true);
        view.setUint16(4, 20, true);
        common(view, 6);
        view.setUint32(42, offset, true);
      }),
      name,
    );
    offset += local.length + name.length + body.length;
  }
  const directorySize = directory.reduce((sum, part) => sum + part.length, 0);
  const end = header(22, (view) => {
    view.setUint32(0, 0x06054b50, true);
    view.setUint16(8, files.length, true);
    view.setUint16(10, files.length, true);
    view.setUint32(12, directorySize, true);
    view.setUint32(16, offset, true);
  });
  const all = [...parts, ...directory, end];
  const result = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of all) {
    result.set(part, at);
    at += part.length;
  }
  return result;
}

/** `_x0007_` stands for a character. */
const escaped = (character: string) =>
  `_x${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`;

/** XML 1.0 forbids these, turns a carriage return into a line feed, and UTF-8 has no half pair. */
const UNWRITABLE =
  "[\\u0000-\\u0008\\u000b-\\u001f\\ufffe\\uffff]|[\\ud800-\\udbff](?![\\udc00-\\udfff])|(?<![\\ud800-\\udbff])[\\udc00-\\udfff]";
/** Also the `_` of a text that would itself look like such a character once it is written. */
const TO_ESCAPE = new RegExp(`_(?=x[0-9a-f]{4}(?:_|${UNWRITABLE}))|${UNWRITABLE}`, "gi");

const escapeXml = (value: string) =>
  value
    .replace(TO_ESCAPE, escaped)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function columnName(index: number): string {
  let name = "";
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26))
    name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
  return name;
}

const DAY_MS = 86_400_000;
/** Cell formats: 0 plain, 1 date, 2 date and time; the bold ones follow in the same order. */
const STYLES = `<cellXfs count="6">${["0", "1"]
  .flatMap((font) =>
    ["0", "14", "22"].map(
      (format) =>
        `<xf numFmtId="${format}" fontId="${font}" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>`,
    ),
  )
  .join("")}</cellXfs>`;

/** The most characters a cell holds; programs refuse or repair a file with more. */
const CELL_CHARACTERS = 32_767;

/** Whether a spreadsheet can hold every text of these rows. Where it cannot, give a CSV file. */
export const fitsXlsx = (rows: readonly XlsxRow[]): boolean =>
  rows.every(({ cells }) =>
    cells.every((cell) => typeof cell !== "string" || cell.length <= CELL_CHARACTERS),
  );

function cellXml(cell: XlsxCell, ref: string, bold: boolean): string {
  const base = bold ? 3 : 0;
  if (cell === null || cell === "") return "";
  if (typeof cell === "number")
    return Number.isFinite(cell) ? `<c r="${ref}" s="${base}"><v>${cell}</v></c>` : "";
  if (typeof cell === "boolean")
    return `<c r="${ref}" s="${base}" t="b"><v>${cell ? 1 : 0}</v></c>`;
  if (typeof cell === "object" && "number" in cell)
    return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(cell.number)
      ? `<c r="${ref}" s="${base}"><v>${cell.number}</v></c>`
      : cellXml(cell.number, ref, bold);
  if (typeof cell === "object") {
    const time = Date.parse(cell.date.length === 10 ? `${cell.date}T00:00:00Z` : `${cell.date}Z`);
    if (Number.isFinite(time)) {
      const style = base + (cell.date.length === 10 ? 1 : 2);
      const days = (time - Date.UTC(1899, 11, 30)) / DAY_MS;
      // Spreadsheets count a 29 February 1900 that never was, and no day before that year.
      const serial = days < 61 ? days - 1 : days;
      return serial < 0
        ? `<c r="${ref}" s="${style}" t="d"><v>${cell.date}</v></c>`
        : `<c r="${ref}" s="${style}"><v>${serial}</v></c>`;
    }
    return cellXml(cell.date, ref, bold);
  }
  // Text is always an inline string, so a value like "=1+1" can never become a formula.
  return `<c r="${ref}" s="${base}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell)}</t></is></c>`;
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml";

export const XLSX_MIME = `${MIME}.sheet`;

/** Throws for rows that do not fit, so that no text is cut without a word. */
export function serializeXlsx(sheetName: string, rows: readonly XlsxRow[]): Uint8Array {
  if (!fitsXlsx(rows)) throw new RangeError("A text is longer than a cell can hold.");
  // Sheet names may not hold these characters, an edge apostrophe or more than 31 characters.
  const name =
    sheetName
      .replace(/[[\]:*?/\\]/g, " ")
      .slice(0, 31)
      .replace(/^'+|'+$/g, "")
      .trim() || "Report";
  const sheet = rows
    .map((row, index) => {
      const cells = row.cells
        .map((cell, column) =>
          cellXml(cell, `${columnName(column)}${index + 1}`, row.bold ?? false),
        )
        .join("");
      return `<row r="${index + 1}">${cells}</row>`;
    })
    .join("");
  return zip([
    {
      name: "[Content_Types].xml",
      text: `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${MIME}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${MIME}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${MIME}.styles+xml"/></Types>`,
    },
    {
      name: "_rels/.rels",
      text: `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${RELATIONS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: "xl/workbook.xml",
      text: `${XML}<workbook xmlns="${MAIN}" xmlns:r="${RELATIONS}"><sheets><sheet name="${escapeXml(name)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      text: `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${RELATIONS}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${RELATIONS}/styles" Target="styles.xml"/></Relationships>`,
    },
    {
      name: "xl/styles.xml",
      text: `${XML}<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${STYLES}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    },
    {
      name: "xl/worksheets/sheet1.xml",
      text: `${XML}<worksheet xmlns="${MAIN}"><sheetData>${sheet}</sheetData></worksheet>`,
    },
  ]);
}
