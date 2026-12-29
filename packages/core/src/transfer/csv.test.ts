import { describe, expect, it } from "vitest";
import { CsvError, neutralizeCell, parseCsv, serializeCsv, serializeExactCsv } from "./csv";

const enc = (s: string) => new TextEncoder().encode(s);
const opts = { charset: "UTF-8" as const, maxColumns: 5, maxRows: 5 };
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof CsvError ? { code: e.code, line: e.line } : e;
  }
  return null;
};

describe("parseCsv", () => {
  it("parses with and without BOM", () => {
    const want = { headers: ["a", "b"], rows: [["1", "2"]], delimiter: "," };
    expect(parseCsv(enc("a,b\n1,2"), opts)).toEqual(want);
    expect(parseCsv(enc("﻿a,b\r\n1,2\r\n"), opts)).toEqual(want);
  });
  it("supports CR line endings and leading blank lines", () => {
    const want = { headers: ["a", "b"], rows: [["1", "2"]], delimiter: "," };
    expect(parseCsv(enc("a,b\r1,2\r"), opts)).toEqual(want);
    expect(parseCsv(enc("\n  \r\na,b\r1,2"), opts)).toEqual(want);
  });
  it("decodes ISO-8859-1", () => {
    const r = parseCsv(new Uint8Array([0x61, 0x0a, 0xe9]), { ...opts, charset: "ISO-8859-1" });
    expect(r.rows).toEqual([["é"]]);
  });
  it("detects semicolon and tab separators and keeps quoted ones", () => {
    expect(parseCsv(enc('Last Name;Company\nŞahin;"A;B"\n'), opts)).toEqual({
      headers: ["Last Name", "Company"],
      rows: [["Şahin", "A;B"]],
      delimiter: ";",
    });
    expect(parseCsv(enc("a\tb\n1,5\t2"), opts)).toMatchObject({
      rows: [["1,5", "2"]],
      delimiter: "\t",
    });
    // "125000,75" in a semicolon file is a decimal comma, not a column.
    expect(parseCsv(enc("Name;Revenue\nX;125000,75"), opts).rows).toEqual([["X", "125000,75"]]);
  });
  it("lets the caller override the detected separator", () => {
    expect(parseCsv(enc("a;b,c\n1;2,3"), { ...opts, delimiter: "," })).toMatchObject({
      headers: ["a;b", "c"],
      delimiter: ",",
    });
  });
  it("decodes the Turkish single-byte charsets", () => {
    // "Şahin;Ilgaz Ğ" in Windows-1254 / ISO-8859-9 (same Turkish letters).
    const bytes = new Uint8Array([
      0x61, 0x3b, 0x62, 0x0a, 0xde, 0x61, 0x68, 0x69, 0x6e, 0x3b, 0xdd, 0xfd, 0xd0, 0xf0, 0xfe,
    ]);
    for (const charset of ["WINDOWS-1254", "ISO-8859-9"] as const)
      expect(parseCsv(bytes, { ...opts, charset }).rows).toEqual([["Şahin", "İıĞğş"]]);
  });
  it("rejects invalid UTF-8", () => {
    expect(code(() => parseCsv(new Uint8Array([0x61, 0x0a, 0xe9]), opts))?.valueOf()).toMatchObject(
      { code: "bad_encoding" },
    );
  });
  it("handles quoted commas, newlines and escapes", () => {
    const r = parseCsv(enc('a,b\n"x,1","l1\r\nl2 ""q"""\n'), opts);
    expect(r.rows).toEqual([["x,1", 'l1\nl2 "q"']]);
  });
  it("reports unterminated quote line", () => {
    expect(code(() => parseCsv(enc('a\n1\n"oops\n'), opts))).toEqual({
      code: "malformed_csv",
      line: 3,
    });
  });
  it("rejects junk after closing quote", () => {
    expect(code(() => parseCsv(enc('a\n"x"y'), opts))).toEqual({ code: "malformed_csv", line: 2 });
  });
  it("pads short rows and rejects long rows", () => {
    expect(parseCsv(enc("a,b,c\n1"), opts).rows).toEqual([["1", "", ""]]);
    expect(code(() => parseCsv(enc("a\n1,2"), opts))).toEqual({ code: "malformed_csv", line: 2 });
  });
  it("validates headers", () => {
    expect(code(() => parseCsv(enc("a,,b\n1"), opts))).toMatchObject({ code: "no_header" });
    expect(parseCsv(enc("a, A ,A,b\n1"), opts).headers).toEqual(["a", "A (2)", "A (3)", "b"]);
    expect(parseCsv(enc("x,x (2),x\n1"), opts).headers).toEqual(["x", "x (2)", "x (3)"]);
    expect(code(() => parseCsv(enc(""), opts))).toMatchObject({ code: "empty_file" });
    expect(code(() => parseCsv(enc(" \n\n"), opts))).toMatchObject({ code: "empty_file" });
  });
  it("skips blanks and stops after more than 10 consecutive", () => {
    const blanks = (n: number) => "\n".repeat(n);
    const o = { ...opts, maxRows: 50 };
    expect(parseCsv(enc(`a\n1${blanks(11)}2`), o).rows).toEqual([["1"], ["2"]]);
    expect(parseCsv(enc(`a\n1${blanks(12)}2`), o).rows).toEqual([["1"]]);
  });
  it("enforces limits exactly", () => {
    expect(parseCsv(enc("a,b,c,d,e\n1"), opts).headers).toHaveLength(5);
    expect(code(() => parseCsv(enc("a,b,c,d,e,f\n1"), opts))).toMatchObject({
      code: "too_many_columns",
    });
    expect(parseCsv(enc("a\n1\n2\n3\n4\n5"), opts).rows).toHaveLength(5);
    expect(code(() => parseCsv(enc("a\n1\n2\n3\n4\n5\n6"), opts))).toMatchObject({
      code: "too_many_rows",
    });
  });
  it("keeps cell whitespace", () => {
    expect(parseCsv(enc("a\n x "), opts).rows).toEqual([[" x "]]);
  });
});

describe("serializeCsv", () => {
  it("round-trips tricky cells", () => {
    const rows = [["x,1", 'q"q', "l1\nl2", " pad ", "plain"]];
    const out = serializeCsv(["a", "b", "c", "d", "e"], rows);
    expect(out.startsWith("﻿")).toBe(false);
    expect(out).toContain("\r\n");
    const back = parseCsv(enc(out), opts);
    expect(back.rows).toEqual(rows);
  });
  it("neutralizes cells", () => {
    expect(serializeCsv(["h"], [["=1+1"]])).toBe("h\r\n'=1+1\r\n");
  });
});

describe("neutralizeCell", () => {
  it("prefixes dangerous non-numeric values", () => {
    for (const v of ["=1+1", "+90 555", "@x", "-", "\tx", "\rx"])
      expect(neutralizeCell(v)).toBe(`'${v}`);
  });
  it("leaves numbers and safe text", () => {
    for (const v of ["-5", "+3.5", "abc", "", "a=b"]) expect(neutralizeCell(v)).toBe(v);
  });
});

it("gives rows of a person's file back unchanged, and guards every other file", () => {
  const cells = [
    "@tag",
    "+901 22",
    "-1,25",
    "=1+1",
    "\tx",
    " a ",
    'a"b',
    "a\nb",
    "'x",
    "x".repeat(40_000),
  ];
  const headers = cells.map((_, index) => `C${index};`);
  const read = (text: string) =>
    parseCsv(new TextEncoder().encode(text), { charset: "UTF-8", maxColumns: 50, maxRows: 5 }).rows;
  expect(read(serializeExactCsv(headers, [cells]))).toEqual([cells]);
  expect(read(serializeCsv(headers, [cells]))[0]?.slice(0, 4)).toEqual([
    ...["'@tag", "'+901 22", "'-1,25", "'=1+1"],
  ]);
});
