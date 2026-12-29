import { describe, expect, it } from "vitest";
import { DATE_CELL, NUMBER_CELL, TEXT_CELL } from "./source-table";
import {
  packed,
  STYLES,
  storedWorkbook,
  type TestSheet,
  textRow,
  workbook,
  workbookParts,
} from "./test-files";
import { serializeXlsx, sourceCell, type XlsxRow } from "./xlsx";
import { lookOf, readXlsx } from "./xlsx-read";

const limits = { maxColumns: 10, maxRows: 50, unpackedBytes: 1_000_000, characters: 100_000 };
const cell = (reference: string, value: string, more = "") =>
  `<c r="${reference}"${more}><v>${value}</v></c>`;
const one = (rows: string, options = {}) => workbook([{ name: "S", rows }], options);
/** The first row under a header with a name for each column. */
const firstRow = async (cells: string, options = {}) => {
  const table = await readXlsx(
    one(`${textRow(1, "A", "B", "C", "D", "E", "F")}<row r="2">${cells}</row>`, options),
    limits,
  );
  return { row: table.rows[0], kinds: [...(table.kinds?.[0] ?? [])] };
};

describe("reading a spreadsheet", () => {
  it("keeps what texts, numbers, dates and formulas are", async () => {
    const { row, kinds } = await firstRow(
      cell("A2", "0", ' t="s"') +
        cell("B2", "1234.5") +
        cell("C2", "46359", ` s="${STYLES.date}"`) +
        cell("D2", "46359.604166666664", ` s="${STYLES.datetime}"`) +
        `<c r="E2" t="str"><f>A2&amp;"x"</f><v>Şişli</v></c>` +
        cell("F2", "0.185", ` s="${STYLES.percent}"`),
      { shared: ['<r><t>Çağ</t></r><r><t xml:space="preserve">rı </t></r><rPh><t>no</t></rPh>'] },
    );
    expect(row).toEqual(["Çağrı ", "1234.5", "2026-12-03", "2026-12-03T14:30:00", "Şişli", "18.5"]);
    expect(kinds).toEqual([TEXT_CELL, NUMBER_CELL, DATE_CELL, DATE_CELL, TEXT_CELL, NUMBER_CELL]);
  });

  it("reads a formula without a stored value and an error as empty", async () => {
    const { row } = await firstRow(
      `<c r="A2"><f>SUM(B1:B9)</f></c>${cell("B2", "#N/A", ' t="e"')}${cell("C2", "1", ' t="b"')}`,
    );
    expect(row?.slice(0, 3)).toEqual(["", "", "true"]);
  });

  it("canonicalizes numeric cells and preserves digits that cannot round-trip", async () => {
    const values = [
      "00123",
      "-00123",
      "123.0",
      "456.00",
      "1E3",
      "0.1",
      "1.10",
      "12345678901234567891",
      "-123.0",
      "-0.10",
    ];
    const rows = values.map((value, index) => {
      const line = index + 2;
      return `<row r="${line}">${cell(`A${line}`, value)}</row>`;
    });
    const table = await readXlsx(one(textRow(1, "Number") + rows.join("")), limits);
    expect(table.rows.flat()).toEqual([
      "00123",
      "-00123",
      "123",
      "456",
      "1000",
      "0.1",
      "1.1",
      "12345678901234567891",
      "-123",
      "-0.1",
    ]);
    expect(table.kinds?.every((row) => row[0] === NUMBER_CELL)).toBe(true);
  });

  it("shows no noise of the calculation, and every digit of an id", async () => {
    const { row } = await firstRow(
      cell("A2", "0.30000000000000004") +
        cell("B2", "1E-7") +
        cell("C2", "900719925474099312") +
        cell("D2", "0.75", ` s="${STYLES.time}"`) +
        cell("E2", "46359", ` s="${STYLES.turkishDate}"`) +
        cell("F2", "1250.75", ` s="${STYLES.money}"`),
    );
    expect(row).toEqual([
      "0.3",
      "0.0000001",
      "900719925474099312",
      "18:00",
      "2026-12-03",
      "1250.75",
    ]);
  });

  it("counts days from 1904 where the file says so, and knows the leap day of 1900", async () => {
    const day = ` s="${STYLES.date}"`;
    expect((await firstRow(cell("A2", "44897", day), { date1904: true })).row?.[0]).toBe(
      "2026-12-03",
    );
    expect((await firstRow(cell("A2", "1", day))).row?.[0]).toBe("1900-01-01");
    expect((await firstRow(cell("A2", "61", day))).row?.[0]).toBe("1900-03-01");
  });

  it("lists the visible sheets and reads the chosen one", async () => {
    const sheet = (name: string, more: Partial<TestSheet> = {}): TestSheet => ({
      name,
      rows: textRow(1, `${name} header`) + textRow(2, "value"),
      ...more,
    });
    const file = workbook([
      sheet("Boş", { rows: "" }),
      sheet("Gizli", { state: "hidden" }),
      sheet("Adaylar"),
      sheet("R&amp;D"),
      sheet("Dış", { external: "http://example.test/other.xlsx" }),
    ]);
    const table = await readXlsx(file, limits);
    expect(table.sheets).toEqual(["Boş", "Adaylar", "R&D"]);
    expect(table).toMatchObject({ sheet: "Adaylar", headers: ["Adaylar header"] });
    expect(await readXlsx(file, limits, "R&D")).toMatchObject({ headers: ["R&D header"] });
    await expect(readXlsx(file, limits, "Boş")).rejects.toMatchObject({ code: "empty_file" });
    await expect(readXlsx(file, limits, "Gizli")).rejects.toMatchObject({
      code: "sheet_not_found",
    });
  });

  it("names rows by their place in the sheet and leaves unused columns out", async () => {
    const table = await readXlsx(
      one(
        `<row r="3">${cell("A3", "7")}<c r="B3"/><c r="D3" t="inlineStr"><is><t>Ad</t></is></c></row>` +
          `<row r="6">${cell("B6", "2")}${cell("D6", "3")}</row><row r="7"><c r="A7" s="1"/></row>` +
          `<row r="8">${cell("D8", "4")}</row>`,
      ),
      limits,
    );
    expect(table).toMatchObject({
      headers: ["7", "B", "Ad"],
      rows: [
        ["", "2", "3"],
        ["", "", "4"],
      ],
      lines: [6, 8],
    });
  });

  it("ends after more than ten empty rows, written or left out", async () => {
    const rows = textRow(1, "A") + textRow(2, "x") + textRow(13, "y") + textRow(25, "z");
    expect((await readXlsx(one(rows), limits)).rows).toEqual([["x"], ["y"]]);
  });

  it("reads what the export writes, deflated or not", async () => {
    const own = serializeXlsx("Kişiler", [{ cells: ["Ad", "Tutar"] }, { cells: ["İpek", 12.5] }]);
    expect(await readXlsx(own, limits)).toMatchObject({
      sheets: ["Kişiler"],
      headers: ["Ad", "Tutar"],
      rows: [["İpek", "12.5"]],
    });
    const texts = [
      ...["SKU_x0041_", "_x0041_x0042_", "_x005F_x0041_", "__x000d__", "_x41_", "x0041_"],
      ...["bell\u0007 and \ufffe", "satır\r\nsatır", "_", "a".repeat(32_767)],
    ];
    const kept = await readXlsx(
      serializeXlsx("S", [{ cells: ["_x0041_"] }, ...texts.map((text) => ({ cells: [text] }))]),
      limits,
    );
    expect(kept.headers).toEqual(["_x0041_"]);
    expect(kept.rows.map(([text]) => text)).toEqual(texts);
    const sheets = [{ name: "S", rows: textRow(1, "A") + textRow(2, "ğ") }];
    expect((await readXlsx(storedWorkbook(sheets), limits)).rows).toEqual([["ğ"]]);
  });
});

describe("a hostile spreadsheet", () => {
  const rejects = (bytes: Uint8Array, code: string, more = {}) =>
    expect(readXlsx(bytes, { ...limits, ...more })).rejects.toMatchObject({ code });

  it("is stopped by what it really unpacks to", async () => {
    const bomb = `${textRow(1, "A")}${" ".repeat(5_000_000)}`;
    const file = one(bomb);
    expect(file.length).toBeLessThan(20_000);
    await rejects(file, "unpacked_too_large");
  });

  it("is stopped when one long text stands in many cells", async () => {
    const rows = Array.from(
      { length: 40 },
      (_, i) => `<row r="${i + 2}">${cell(`A${i + 2}`, "0", ' t="s"')}</row>`,
    ).join("");
    await rejects(
      one(textRow(1, "A") + rows, { shared: [`<t>${"x".repeat(5_000)}</t>`] }),
      "unpacked_too_large",
    );
  });

  it("is stopped at too many entries, however short they are", async () => {
    const parts = workbookParts([{ name: "S", rows: textRow(1, "A") }]).map((part) =>
      part.name === "xl/sharedStrings.xml"
        ? { ...part, text: `<sst>${"<si/>".repeat(100_000)}</sst>` }
        : part,
    );
    await rejects(packed(parts), "unpacked_too_large");
  });

  it("is stopped at too many rows or columns", async () => {
    const rows = Array.from({ length: 51 }, (_, i) => textRow(i + 2, "x")).join("");
    await rejects(one(textRow(1, "A") + rows), "too_many_rows");
    await rejects(one(`<row r="1">${cell("ZZ1", "1")}</row>`), "too_many_columns");
    await rejects(one(`<row r="1">${cell("ZZZZ1", "1")}</row>`), "malformed_xlsx");
  });

  it("may not declare entities", async () => {
    const parts = workbookParts([{ name: "S", rows: "" }]).map((part) =>
      part.name.endsWith("sheet1.xml")
        ? {
            ...part,
            text: `<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><worksheet><sheetData>${textRow(1, "&a;")}</sheetData></worksheet>`,
          }
        : part,
    );
    await rejects(packed(parts), "malformed_xlsx");
  });

  it("is refused when it is no spreadsheet, damaged or cut off", async () => {
    const file = one(textRow(1, "A"));
    await rejects(new TextEncoder().encode("PK not a spreadsheet"), "malformed_xlsx");
    await rejects(file.subarray(0, file.length - 30), "malformed_xlsx");
    await rejects(packed([{ name: "word/document.xml", text: "<a/>" }]), "malformed_xlsx");
    const parts = workbookParts([{ name: "S", rows: textRow(1, "A") }]);
    await rejects(packed([...parts, ...parts.slice(-1)]), "malformed_xlsx");
    const broken = Buffer.from(file);
    broken.fill(0xff, 40, 120);
    await rejects(broken, "malformed_xlsx");
  });

  it("is told apart from the old format, which a password brings too", async () => {
    await rejects(Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1), "old_spreadsheet");
  });
});

describe("number formats", () => {
  it.each([
    ["General", "plain"],
    ["#,##0.00", "plain"],
    ['0 "days"', "plain"],
    ["[Red]0.00", "plain"],
    ["0.0%", "percent"],
    ["dd.mm.yyyy", "date"],
    ["mmm yy", "date"],
    ["[$-F800]dddd, mmmm dd, yyyy", "date"],
    ["dd/mm/yyyy hh:mm", "datetime"],
    ["h:mm AM/PM", "time"],
    ["[h]:mm:ss", "elapsed"],
  ])("knows what %s shows", (code, look) => {
    expect(lookOf(code)).toBe(look);
  });
});

it("lets other work in while it reads a large file", async () => {
  const rows = Array.from({ length: 5_000 }, (_, index) =>
    textRow(index + 2, ...Array.from({ length: 20 }, (_, column) => `Değer ${index}-${column}`)),
  ).join("");
  const file = one(textRow(1, ..."ABCDEFGHIJKLMNOPQRST") + rows);
  let turns = 0;
  let longest = 0;
  let last = performance.now();
  let reading = true;
  const other = () => {
    turns++;
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
    if (reading) setImmediate(other);
  };
  setImmediate(other);
  const table = await readXlsx(file, {
    maxColumns: 500,
    maxRows: 5_000,
    unpackedBytes: 100_000_000,
    characters: 10_000_000,
  });
  reading = false;
  expect(table.rows).toHaveLength(5_000);
  expect(turns).toBeGreaterThan(5);
  // One piece of work is a few milliseconds; the rest is room for a busy machine.
  expect(longest).toBeLessThan(500);
});

it("preserves significant source digits so a numeric import can reject precision loss", async () => {
  const { row } = await firstRow(
    cell("A2", "999999999999999999999999.99") +
      cell("B2", "1.00000000000000001E24") +
      cell("C2", "0.1000000000000000001", ` s="${STYLES.percent}"`),
  );
  expect(row?.slice(0, 3)).toEqual([
    "999999999999999999999999.99",
    "1000000000000000010000000",
    "10.00000000000000001",
  ]);
});

describe("the writer as the inverse of the reader", () => {
  const limits = { maxColumns: 50, maxRows: 5_000, unpackedBytes: 5e7, characters: 5e7 };
  /** The same numbers every time (mulberry32). */
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const read = async (rows: readonly XlsxRow[]) => {
    const headers = (rows[0]?.cells ?? []).map((_, index) => `C${index}`);
    return readXlsx(serializeXlsx("Sheet", [{ cells: headers }, ...rows]), limits);
  };

  it("gives back every text, number and date it was given", async () => {
    const next = random(1229);
    const int = (below: number) => Math.floor(next() * below);
    const digits = (length: number) => Array.from({ length }, () => int(10)).join("");
    const pieces = [
      ...["_x0041_", "_x005F_", "_x0041", "_x", "_", "x0007_", "0007_", "\u0007", "\u0000", "\r"],
      ...["\n", "\t", "\r\n", " ", "&amp;", "<b>", "]]>", '"', "'", "=1+1", "İıŞşĞğÇçÖöÜü", "🎉"],
      ...["\ud83d", "\ude00", "\ufffe", "\uffff", "+00123", "-0", "1,5", "31.12.2026", "a"],
    ];
    const text = () => {
      const made = Array.from({ length: 1 + int(6) }, () => pieces[int(pieces.length)]).join("");
      return made.trim() ? made : "a";
    };
    const sign = () => ["", "", "-", "+"][int(4)] ?? "";
    const number = () =>
      [
        () => `${sign()}${digits(1 + int(25))}`,
        () => `00${digits(1 + int(8))}`,
        () => `${sign()}${1 + int(9)}${digits(int(14))}.${digits(1 + int(20))}`,
        () => `0.${"0".repeat(int(9))}${digits(1 + int(12))}`,
        () => `${1 + int(9)}.${digits(3)}E${["+", "-"][int(2)]}${int(25)}`,
      ][int(5)]?.() ?? "";
    const date = () => {
      const day = new Date(Date.UTC(1899, 11, 31) + next() * 8_100 * 365 * 86_400_000);
      return day.toISOString().slice(0, int(3) ? 19 : 10);
    };
    const rows = Array.from({ length: 1_500 }, () => {
      const cells = Array.from(
        { length: 6 },
        (): [string, number] =>
          [
            (): [string, number] => [text(), TEXT_CELL],
            (): [string, number] => [number(), NUMBER_CELL],
            (): [string, number] => [date(), DATE_CELL],
            (): [string, number] => ["", TEXT_CELL],
          ][int(4)]?.() ?? ["", TEXT_CELL],
      );
      return [...cells, ["end", TEXT_CELL] as [string, number]];
    });
    const first = await read(
      rows.map((row) => ({ cells: row.map((cell) => sourceCell(...cell)) })),
    );
    expect(first.rows).toHaveLength(rows.length);
    for (const [index, row] of rows.entries())
      for (const [column, [value, kind]] of row.entries()) {
        const back = [first.rows[index]?.[column], first.kinds?.[index]?.[column]];
        // A file may write one number in several ways; its value is what counts the first time.
        if (kind === NUMBER_CELL && !/^[+-]?\d+$/.test(value))
          expect([Number(back[0]).toPrecision(14), back[1]]).toEqual([
            Number(value).toPrecision(14),
            kind,
          ]);
        else expect(back).toEqual([value, kind]);
      }
    // What was read once stays as it is, to the last digit.
    const again = await read(
      first.rows.map((row, index) => ({
        cells: row.map((value, column) => sourceCell(value, first.kinds?.[index]?.[column] ?? 0)),
      })),
    );
    expect(again.rows).toEqual(first.rows);
    expect(again.kinds).toEqual(first.kinds);
  });

  it("keeps the digits and the days that are easily lost", async () => {
    const cells: [string, number][] = [
      ["100.0000000000000001", NUMBER_CELL],
      ["123456789012345.6789", NUMBER_CELL],
      ["+00123", NUMBER_CELL],
      ["-12345678901234567890", NUMBER_CELL],
      ["2027-01-15T07:45:39", DATE_CELL],
      ["1900-01-01", DATE_CELL],
      ["1900-02-28", DATE_CELL],
      ["1900-03-01T23:59:59", DATE_CELL],
      ["1850-06-01", DATE_CELL],
      ["_x0041\u0007", TEXT_CELL],
    ];
    const table = await read([{ cells: cells.map((cell) => sourceCell(...cell)) }]);
    expect(table.rows[0]).toEqual(cells.map(([value]) => value));
    expect([...(table.kinds?.[0] ?? [])]).toEqual(cells.map(([, kind]) => kind));
  });

  it("reads a cell of spaces alone as an empty one", async () => {
    expect((await read([{ cells: ["  ", "a", ""] }])).rows).toEqual([["", "a", ""]]);
  });
});
