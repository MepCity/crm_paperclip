import { expect, test } from "vitest";
import { DOTTED_DAY_FIRST_FORMAT, formatNumberInput, parseNumberInput } from "./index";

const TR = DOTTED_DAY_FIRST_FORMAT;
const EN = { locale: "en-US" };
const read = (
  text: string,
  options: Parameters<typeof parseNumberInput>[1] = TR,
  digits?: number,
) => {
  const parsed = parseNumberInput(text, options, { maximumFractionDigits: digits });
  return parsed.kind === "number" ? parsed.value : parsed.kind === "empty" ? "" : parsed.reason;
};

test.each([
  ["2.500", 2500],
  ["2.500,50", 2500.5],
  ["1.234.567,891", 1234567.891],
  ["12,5", 12.5],
  ["2500", 2500],
  ["25000,50", 25000.5],
  [" 1.234,55 ", 1234.55],
  ["TL 1.234,55", 1234.55],
  ["1.234,55 ₺", 1234.55],
  ["-1.250,5", -1250.5],
  [",5", 0.5],
  ["5,", 5],
  ["0", 0],
  ["-0", 0],
  // A dot that cannot be grouping has one other reading.
  ["12.5", 12.5],
  ["1234.56", 1234.56],
  ["1234.567", 1234.567],
  ["0.125", 0.125],
  ["41.0082", 41.0082],
])("day-first dotted organization: %s is %s", (text, value) => {
  expect(read(text)).toBe(value);
});

test.each([
  ["1.23.4"],
  ["1.23,4"],
  ["1.2345,6"],
  ["1,2,3"],
  ["1,234.56"],
  ["abc"],
  ["12abc"],
  ["1 234"],
  ["--5"],
  ["1e5"],
  ["."],
  [","],
  ["-"],
  ["0.125.000"],
  ["Infinity"],
])("never turns %s into a number", (text) => {
  expect(read(text)).toBe("malformed");
});

test("blank text is empty, not zero", () => {
  expect(read("  ")).toBe("");
});

test("the same rules mirror for a dot-decimal organization", () => {
  expect(read("2,500", EN)).toBe(2500);
  expect(read("2,500.50", EN)).toBe(2500.5);
  expect(read("12,5", EN)).toBe(12.5);
  expect(read("2.500", EN)).toBe(2.5);
  expect(read("1,23,4", EN)).toBe("malformed");
});

test("a space that groups digits is accepted in any form", () => {
  expect(read("1\u202f234,5", { locale: "fr-FR" })).toBe(1234.5);
  expect(read("1 234,5", { locale: "fr-FR" })).toBe(1234.5);
  expect(read("1 23", { locale: "fr-FR" })).toBe("malformed");
});

test("more decimals than the field keeps are refused, trailing zeros are not", () => {
  expect(read("12,555", TR, 2)).toBe("precision");
  expect(read("12,500", TR, 2)).toBe(12.5);
  expect(read("1,234", TR, 9)).toBe(1.234);
});

test.each([0, 1.234, 1234.565, 2500, 0.1, -12.5, 1234567.89, 0.000001234, 41.008238, 1e21])(
  "a stored %s survives being shown and read again",
  (value) => {
    expect(read(formatNumberInput(value, TR))).toBe(value);
    expect(read(formatNumberInput(value, EN), EN)).toBe(value);
  },
);

test("rejects changed significant digits and honors the field's digit limit", () => {
  expect(read("999999999999999999999999,99", TR, 2)).toBe("tooLarge");
  expect(read("1000000000000000,01", TR, 2)).toBe("tooLarge");
  expect(read("0,123456789012345678", TR, 9)).toBe("tooLarge");
  expect(read("90000000000000,25", TR, 2)).toBe(90000000000000.25);
  expect(read("0001,25000", TR, 2)).toBe(1.25);
  expect(parseNumberInput("123,45", TR, { maximumDigits: 4 })).toEqual({
    kind: "invalid",
    reason: "tooLarge",
  });
  expect(parseNumberInput("9007199254740992", TR, { integer: true })).toEqual({
    kind: "invalid",
    reason: "tooLarge",
  });
});
