import { crc32 } from "node:zlib";
import { expect, it } from "vitest";
import { fitsXlsx, serializeXlsx } from "./xlsx";

/** Reads the archive through its directory, as a spreadsheet program does. */
function unzip(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer);
  const end = bytes.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const files = new Map<string, string>();
  let at = view.getUint32(end + 16, true);
  for (let index = 0; index < view.getUint16(end + 10, true); index++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const local = view.getUint32(at + 42, true);
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    const start = local + 30 + view.getUint16(local + 26, true);
    const data = bytes.subarray(start, start + size);
    expect(view.getUint32(at + 16, true)).toBe(crc32(data));
    files.set(name, new TextDecoder().decode(data));
    at += 46 + nameLength;
  }
  return files;
}

it("writes typed cells into a readable archive", () => {
  const files = unzip(
    serializeXlsx("Q1/Q2: İş", [
      { cells: ["Ad", "Tutar"], bold: true },
      { cells: ["Çağrı & <Oğlu>", 1234.5, null, true, { date: "2026-01-31" }] },
      { cells: ["=1+1", { date: "2026-01-31T12:00:00" }] },
    ]),
  );
  expect([...files.keys()]).toContain("xl/worksheets/sheet1.xml");
  expect(files.get("xl/workbook.xml")).toContain('name="Q1 Q2  İş"');
  const sheet = files.get("xl/worksheets/sheet1.xml") ?? "";
  expect(sheet).toContain("Çağrı &amp; &lt;Oğlu&gt;");
  expect(sheet).toContain('<c r="B2" s="0"><v>1234.5</v></c>');
  expect(sheet).toContain('<c r="D2" s="0" t="b"><v>1</v></c>');
  // 2026-01-31 is day 46053 of the spreadsheet calendar.
  expect(sheet).toContain('<c r="E2" s="1"><v>46053</v></c>');
  expect(sheet).toContain('<c r="B3" s="2"><v>46053.5</v></c>');
  expect(sheet).toContain('<c r="A3" s="0" t="inlineStr">');
  expect(sheet).not.toContain("<f>");
});

it("never cuts a text that is longer than a cell can hold", () => {
  const rows = [{ cells: ["Not"] }, { cells: [`${"a".repeat(32_767)}END`] }];
  expect(fitsXlsx(rows)).toBe(false);
  expect(() => serializeXlsx("S", rows)).toThrow(RangeError);
  expect(fitsXlsx([{ cells: ["a".repeat(32_767), 1, null, { date: "2026-01-31" }] }])).toBe(true);
});
