import { AppError } from "../errors";
import { decimalNotation, losesNumericDigits } from "../format/number-input";
import { turnTaker } from "../turns";
import { MAX_CONSECUTIVE_BLANK_ROWS } from "./csv";
import { PackedFile, PackedFileError } from "./packed-file";
import { DATE_CELL, NUMBER_CELL, type SourceTable, TEXT_CELL, uniqueHeaders } from "./source-table";
import { attribute, XmlError, type XmlHandler, XmlScanner } from "./xml-scan";

export interface XlsxLimits {
  maxColumns: number;
  maxRows: number;
  /** Bytes of all parts that are read, unpacked. */
  unpackedBytes: number;
  /** Characters of all cells and of the shared texts; one long text can stand in many cells. */
  characters: number;
}
export interface XlsxTable extends SourceTable {
  /** Names of the sheets a person sees in the file, in its order. */
  sheets: string[];
  sheet: string;
}

const OLD_FORMAT = [0xd0, 0xcf, 0x11, 0xe0];
const damaged = () => new AppError("malformed_xlsx", "The spreadsheet cannot be read.");
const tooLarge = () => new AppError("unpacked_too_large", "The spreadsheet unpacks to too much.");
const empty = () => new AppError("empty_file", "The sheet is empty.");

type Look = "plain" | "percent" | "date" | "datetime" | "time" | "elapsed";
/** Built-in number formats; the ones in between are numbers, and 27 to 58 belong to East Asia. */
const BUILT_IN: Readonly<Record<number, Look>> = {
  ...{ 9: "percent", 10: "percent" },
  ...{ 14: "date", 15: "date", 16: "date", 17: "date", 22: "datetime" },
  ...{ 18: "time", 19: "time", 20: "time", 21: "time", 45: "time", 46: "elapsed", 47: "time" },
  ...Object.fromEntries(
    [27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 57, 58].map((id) => [id, "date"]),
  ),
};

/** What a number format makes of a number. */
export function lookOf(code: string): Look {
  const shown = (code.split(";")[0] ?? "")
    .replace(/"[^"]*"/g, "")
    .replace(/[\\_*]./g, "")
    .replace(/AM\/PM|A\/P/gi, "h");
  if (/\[(h+|m+|s+)\]/i.test(shown)) return "elapsed";
  const plain = shown.replace(/\[[^\]]*\]/g, "");
  if (/general/i.test(plain)) return "plain";
  const time = /[hs]/i.test(plain);
  if (/[yd]/i.test(plain) || (/m/i.test(plain) && !time)) return time ? "datetime" : "date";
  if (time) return "time";
  return plain.includes("%") ? "percent" : "plain";
}

const PLAIN = new Intl.NumberFormat("en-US", {
  useGrouping: false,
  maximumFractionDigits: 20,
});
/** Spreadsheets keep 15 digits; the rest is noise of the calculation (`0.30000000000000004`). */
const plainNumber = (value: number) => PLAIN.format(Number(value.toPrecision(15)));

const two = (value: number) => String(value).padStart(2, "0");
const DAY_SECONDS = 86_400;
/** The day number of 1 January 10000: nothing after it is a date in a spreadsheet. */
const LAST_DAY = 2_958_466;

/** A day number and its fraction as the wall clock the cell shows. */
function cellOfNumber(value: number, look: Look, from1904: boolean): [string, number] {
  if (value < 0 || value >= LAST_DAY) return [plainNumber(value), NUMBER_CELL];
  let seconds = Math.round(value * DAY_SECONDS);
  if (look === "elapsed" || (look === "time" && value < 1)) {
    const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
    return [`${two(h)}:${two(m)}${s ? `:${two(s)}` : ""}`, TEXT_CELL];
  }
  if (from1904) seconds += 1_462 * DAY_SECONDS;
  // Spreadsheets count a 29 February 1900 that never was.
  else if (value < 60) seconds += DAY_SECONDS;
  const iso = new Date(Date.UTC(1899, 11, 30) + seconds * 1000).toISOString();
  return [
    look === "date" && seconds % DAY_SECONDS === 0 ? iso.slice(0, 10) : iso.slice(0, 19),
    DATE_CELL,
  ];
}

/** `_x000D_` stands for a character that XML cannot hold. */
const unescaped = (text: string) =>
  text.includes("_x")
    ? text.replace(/_x([0-9a-f]{4})_/gi, (_, code) =>
        String.fromCharCode(Number.parseInt(code, 16)),
      )
    : text;

function columnOf(reference: string): number {
  let column = 0;
  for (let i = 0; i < reference.length; i++) {
    const code = reference.charCodeAt(i) & ~0x20;
    if (code < 65 || code > 90) break;
    column = column * 26 + code - 64;
    if (column > 16_384) throw damaged();
  }
  return column - 1;
}
function columnName(index: number): string {
  let name = "";
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26))
    name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
  return name;
}

const ENTRY_COST = 20;
/** Spreadsheet programs allow 255 characters. */
const MAX_FORMAT_CODE = 500;
const nothing: XmlHandler = { open() {}, close() {}, text() {} };

/**
 * Reads one sheet of an .xlsx workbook. Formulas are never calculated: the value the file stores
 * for them counts. Macros, links to other files and everything else in the archive are not looked
 * at. The work gives way to other requests, so that a large file holds up nobody.
 */
export async function readXlsx(
  bytes: Uint8Array,
  limits: XlsxLimits,
  chosen?: string,
): Promise<XlsxTable> {
  if (OLD_FORMAT.every((byte, index) => bytes[index] === byte))
    throw new AppError("old_spreadsheet", "Save the spreadsheet as .xlsx without a password.");
  try {
    return await new Workbook(new PackedFile(bytes, limits.unpackedBytes), limits).read(chosen);
  } catch (error) {
    if (error instanceof PackedFileError)
      throw error.reason === "too_large" ? tooLarge() : damaged();
    if (error instanceof XmlError) throw damaged();
    throw error;
  }
}

class Workbook {
  private readonly turn = turnTaker();
  private characters: number;
  private looks: Look[] = [];
  private shared: string[] = [];
  private from1904 = false;

  constructor(
    private readonly file: PackedFile,
    private readonly limits: XlsxLimits,
  ) {
    this.characters = limits.characters;
  }

  private async scan(part: string, handler: Partial<XmlHandler>, enough = () => false) {
    const scanner = new XmlScanner({ ...nothing, ...handler });
    let decoder: TextDecoder | undefined;
    const decoded = (chunk?: Buffer) => {
      try {
        return decoder?.decode(chunk, { stream: chunk !== undefined }) ?? "";
      } catch {
        throw damaged();
      }
    };
    for await (const chunk of this.file.read(part)) {
      decoder ??= new TextDecoder(
        chunk[0] === 0xff && chunk[1] === 0xfe
          ? "utf-16le"
          : chunk[0] === 0xfe && chunk[1] === 0xff
            ? "utf-16be"
            : "utf-8",
        { fatal: true },
      );
      scanner.push(decoded(chunk));
      if (enough()) return;
      const wait = this.turn();
      if (wait) await wait;
    }
    scanner.push(decoded());
    scanner.end();
  }

  /** Where the parts named by a part lie; what lies outside the file is not among them. */
  private async relations(part: string): Promise<Map<string, { type: string; target: string }>> {
    const slash = part.lastIndexOf("/") + 1;
    const found = new Map<string, { type: string; target: string }>();
    const path = `${part.slice(0, slash)}_rels/${part.slice(slash)}.rels`;
    if (!this.file.has(path)) return found;
    await this.scan(path, {
      open: (name, attributes) => {
        if (name !== "Relationship" || attribute(attributes, "TargetMode") === "External") return;
        this.entry();
        const target = attribute(attributes, "Target") ?? "";
        found.set(attribute(attributes, "Id") ?? "", {
          type: (attribute(attributes, "Type") ?? "").split("/").pop() ?? "",
          target: target.startsWith("/") ? target.slice(1) : resolved(part.slice(0, slash), target),
        });
      },
    });
    return found;
  }

  /** What is kept in memory for an entry of the file, however short its markup is. */
  private entry() {
    this.characters -= ENTRY_COST;
    if (this.characters < 0) throw tooLarge();
  }
  private take(text: string): string {
    this.characters -= text.length;
    if (this.characters < 0) throw tooLarge();
    return text;
  }

  async read(chosen: string | undefined): Promise<XlsxTable> {
    const roots = [...(await this.relations("")).values()];
    const book = roots.find(({ type }) => type === "officeDocument")?.target ?? "xl/workbook.xml";
    const relations = await this.relations(book);
    const listed: { name: string; part: string; hidden: boolean }[] = [];
    await this.scan(book, {
      open: (name, attributes) => {
        if (name === "workbookPr")
          this.from1904 = ["1", "true"].includes(attribute(attributes, "date1904") ?? "");
        if (name !== "sheet") return;
        this.entry();
        const relation = relations.get(attribute(attributes, "id") ?? "");
        // A chart can have a sheet of its own.
        if (relation?.type !== "worksheet" || !this.file.has(relation.target)) return;
        listed.push({
          name: attribute(attributes, "name") ?? "",
          part: relation.target,
          hidden: (attribute(attributes, "state") ?? "visible") !== "visible",
        });
      },
    });
    const seen = listed.filter(({ hidden }) => !hidden);
    const sheets = seen.length ? seen : listed;
    if (!sheets.length) throw damaged();
    const part = (type: string) =>
      [...relations.values()].find((item) => item.type === type && this.file.has(item.target))
        ?.target;
    const styles = part("styles");
    if (styles) await this.readStyles(styles);
    const texts = part("sharedStrings");
    if (texts) await this.readShared(texts);

    const wanted = chosen === undefined ? sheets : sheets.filter(({ name }) => name === chosen);
    if (!wanted.length)
      throw new AppError("sheet_not_found", "The file has no sheet of this name.");
    // Without a choice an empty first sheet is passed over.
    for (const sheet of wanted) {
      const table = await this.readSheet(sheet.part);
      if (table) return { ...table, sheets: sheets.map(({ name }) => name), sheet: sheet.name };
    }
    throw empty();
  }

  private async readStyles(part: string) {
    const formats = new Map<number, Look>();
    let inCells = false;
    await this.scan(part, {
      open: (name, attributes) => {
        if (name === "numFmt" || name === "xf") this.entry();
        if (name === "cellXfs") inCells = true;
        else if (name === "numFmt")
          formats.set(
            Number(attribute(attributes, "numFmtId")),
            lookOf((attribute(attributes, "formatCode") ?? "").slice(0, MAX_FORMAT_CODE)),
          );
        else if (name === "xf" && inCells) {
          const id = Number(attribute(attributes, "numFmtId") ?? 0);
          this.looks.push(formats.get(id) ?? BUILT_IN[id] ?? "plain");
        }
      },
      close: (name) => {
        if (name === "cellXfs") inCells = false;
      },
    });
  }

  private async readShared(part: string) {
    let text = "";
    let reading = false;
    let phonetic = false;
    await this.scan(part, {
      open: (name) => {
        if (name === "si") {
          this.entry();
          text = "";
        } else if (name === "rPh") phonetic = true;
        else if (name === "t") reading = !phonetic;
      },
      text: (piece) => {
        if (reading) text += this.take(piece);
      },
      close: (name) => {
        if (name === "t") reading = false;
        else if (name === "rPh") phonetic = false;
        else if (name === "si") this.shared.push(unescaped(text));
      },
    });
  }

  /** Null for a sheet without a value. */
  private async readSheet(part: string): Promise<SourceTable | null> {
    const { maxColumns, maxRows } = this.limits;
    let headers: string[] | null = null;
    const rows: { texts: string[]; kinds: number[] }[] = [];
    const lines: number[] = [];
    const filled = new Set<number>();
    let line = 0;
    let blank = 0;
    let done = false;
    let texts: string[] = [];
    let kinds: number[] = [];
    let column = -1;
    let type = "n";
    let style = 0;
    let value = "";
    let reading = false;
    let phonetic = false;

    const endCell = () => {
      const [text, kind] = this.valueOf(type, value, style);
      if (!text.trim()) return;
      if (column >= maxColumns) throw new AppError("too_many_columns", "Too many columns.");
      texts[column] = this.take(text);
      kinds[column] = kind;
    };
    const endRow = () => {
      if (!texts.length) {
        if (headers && ++blank > MAX_CONSECUTIVE_BLANK_ROWS) done = true;
        return;
      }
      blank = 0;
      for (const index of texts.keys()) if (texts[index]) filled.add(index);
      if (!headers) {
        headers = Array.from(texts, (text) => (text ?? "").trim().replace(/\s+/g, " "));
        return;
      }
      if (rows.length >= maxRows) throw new AppError("too_many_rows", "Too many rows.");
      rows.push({ texts, kinds });
      lines.push(line);
    };
    await this.scan(
      part,
      {
        open: (name, attributes) => {
          if (done) return;
          if (name === "c") {
            const reference = attribute(attributes, "r");
            column = reference ? columnOf(reference) : column + 1;
            type = attribute(attributes, "t") ?? "n";
            style = Number(attribute(attributes, "s") ?? 0);
            value = "";
          } else if (name === "v") reading = true;
          else if (name === "t") reading = !phonetic;
          else if (name === "rPh") phonetic = true;
          else if (name === "row") {
            const at = Number(attribute(attributes, "r"));
            const next = at > line ? at : line + 1;
            // Rows without a cell are often left out of the file.
            if (headers) blank += next - line - 1;
            if (blank > MAX_CONSECUTIVE_BLANK_ROWS) done = true;
            line = next;
            texts = [];
            kinds = [];
            column = -1;
          }
        },
        text: (piece) => {
          if (reading && !done) value += piece;
        },
        close: (name) => {
          if (done) return;
          if (name === "v" || name === "t") reading = false;
          else if (name === "rPh") phonetic = false;
          else if (name === "c") endCell();
          else if (name === "row") endRow();
        },
      },
      () => done,
    );
    const names = headers as string[] | null;
    if (!names) return null;
    // A column without a name keeps the letter it has in the sheet; an unused one is left out.
    const columns = [...filled].sort((a, b) => a - b);
    const packed: string[][] = [];
    const types: Uint8Array[] = [];
    for (const row of rows) {
      packed.push(columns.map((index) => row.texts[index] ?? ""));
      types.push(Uint8Array.from(columns, (index) => row.kinds[index] ?? TEXT_CELL));
      const wait = this.turn();
      if (wait) await wait;
    }
    return {
      headers: uniqueHeaders(columns.map((index) => names[index] || columnName(index))),
      rows: packed,
      kinds: types,
      lines,
    };
  }

  private valueOf(type: string, value: string, style: number): [string, number] {
    if (type === "s") return [this.shared[Number(value)] ?? "", TEXT_CELL];
    if (type === "inlineStr" || type === "str") return [unescaped(value), TEXT_CELL];
    if (type === "b") return [value.trim() === "1" ? "true" : "false", TEXT_CELL];
    // An error such as #N/A is no value.
    if (type === "e" || !value.trim()) return ["", TEXT_CELL];
    if (type === "d") {
      const day = value.trim().replace(/(\.\d+)?Z?$/, "");
      return [day, /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d)?$/.test(day) ? DATE_CELL : TEXT_CELL];
    }
    const source = value.trim();
    const look = this.looks[style] ?? "plain";
    // Integer cells can be identifiers. Keep leading zeroes and every original digit.
    if (look === "plain" && /^[+-]?\d+$/.test(source)) return [source, NUMBER_CELL];
    if (
      (look === "plain" || look === "percent") &&
      /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(source)
    ) {
      const digits = decimalNotation(source, look === "percent" ? 2 : 0);
      const number = Number(digits);
      if (losesNumericDigits(digits, number)) return [digits, NUMBER_CELL];
      if (!Number.isInteger(number)) {
        const clean = Number(number.toPrecision(15));
        // Keep the existing removal of calculation noise beyond the supported decimal places.
        if (clean.toFixed(9) === number.toFixed(9))
          return [decimalNotation(String(clean)), NUMBER_CELL];
      }
      return [decimalNotation(String(number)), NUMBER_CELL];
    }
    const number = Number(source);
    return Number.isFinite(number) ? cellOfNumber(number, look, this.from1904) : ["", TEXT_CELL];
  }
}

function resolved(folder: string, target: string): string {
  const parts = folder.split("/").filter(Boolean);
  for (const step of target.split("/"))
    if (step === "..") parts.pop();
    else if (step && step !== ".") parts.push(step);
  return parts.join("/");
}
