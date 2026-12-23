import { describe, expect, it } from "vitest";
import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization } from "../format";
import { columnHint, readDate } from "./column-format";
import { parseSourceTime } from "./import";
import { DATE_CELL, NUMBER_CELL, TEXT_CELL } from "./source-table";

const usual = formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT);
const hint = (...values: string[]) =>
  columnHint(
    { headers: ["x"], rows: values.map((value) => [value]) },
    0,
    usual,
    (text) => parseSourceTime(text, "UTC") !== null,
  );

describe("dates as people write them", () => {
  it.each([
    ["3.12.2026", "dmy", "2026-12-03"],
    ["12/03/2026", "mdy", "2026-12-03"],
    ["3 Aralık 2026", "dmy", "2026-12-03"],
    ["3 Ağu 26", "dmy", "2026-08-03"],
    ["Dec 3, 2026", "mdy", "2026-12-03"],
    ["2026/12/3", "ymd", "2026-12-03"],
    ["2026-12-03", "mdy", "2026-12-03"],
    ["3.12.2026 14:30", "dmy", "2026-12-03T14:30:00"],
    ["12/3/2026 2:30 PM", "mdy", "2026-12-03T14:30:00"],
    ["12/3/2026 12:05 AM", "mdy", "2026-12-03T00:05:00"],
    ["1.2.75", "dmy", "1975-02-01"],
  ] as const)("reads %s as %s", (text, order, expected) => {
    expect(readDate(text, order)).toBe(expected);
  });

  it.each(["31.02.2026", "12.31.2026", "yarın", "3.12", "3.12.2026 25:00", "3.12.202"])(
    "refuses %s",
    (text) => expect(readDate(text, "dmy")).toBeNull(),
  );
});

describe("what a column holds", () => {
  it("names a date format only where the dates would be read wrongly", () => {
    expect(hint("03.12.2026", "31.12.2026")).toEqual({ type: "date" });
    expect(hint("03/12/2026", "12/31/2026")).toEqual({ type: "date", date: "mdy" });
    expect(hint("3 Aralık 2026", "")).toEqual({ type: "date", date: "dmy" });
    expect(hint("2026-12-03 10:00:00")).toEqual({ type: "datetime" });
  });

  it("names a number format only when the person writes numbers differently", () => {
    expect(hint("1.234,50", "12,5").number).toBeUndefined();
    expect(hint("1,234.50", "12.75")).toEqual({ type: "double", number: "comma-dot" });
    expect(hint("12", "7")).toEqual({ type: "integer" });
  });

  it("puts what the file knows and what was typed as a text together", () => {
    const mixed = (...cells: [string, number][]) =>
      columnHint(
        {
          headers: ["x"],
          rows: cells.map(([text]) => [text]),
          kinds: cells.map(([, kind]) => Uint8Array.of(kind)),
        },
        0,
        usual,
        (text) => parseSourceTime(text, "UTC") !== null,
      );
    const [text, number, date] = [TEXT_CELL, NUMBER_CELL, DATE_CELL];
    expect(mixed(["2026-12-03", date], ["3 Ağustos 2026", text])).toEqual({
      type: "date",
      date: "dmy",
    });
    expect(mixed(["2500.75", number], ["1.250,5", text])).toEqual({ type: "double" });
    expect(mixed(["7", number], ["1,250.5", text])).toEqual({
      type: "double",
      number: "comma-dot",
    });
    expect(mixed(["7", number], ["yok", text])).toEqual({ type: "text" });
    expect(mixed(["7", number], ["2026-12-03", date])).toEqual({ type: "text" });
    expect(mixed(["7", number], ["8", number])).toEqual({ type: "integer" });
  });

  it("tells codes, phones, addresses and answers from numbers and texts", () => {
    expect(hint("0532 000 00 00", "0212 000 00 00").type).toBe("phone");
    expect(hint("+905320000000").type).toBe("phone");
    expect(hint("a@example.test").type).toBe("email");
    expect(hint("www.example.test").type).toBe("website");
    expect(hint("Evet", "hayır").type).toBe("boolean");
    expect(hint("06100", "01200").type).toBe("text");
    expect(hint("A", "x\ny").type).toBe("textarea");
    expect(hint("", " ").type).toBe("text");
    // A long text costs no time, whatever it is made of.
    expect(hint(`${"1.".repeat(500_000)} `).type).toBe("textarea");
    expect(readDate("1-".repeat(500_000), "dmy")).toBeNull();
  });
});
