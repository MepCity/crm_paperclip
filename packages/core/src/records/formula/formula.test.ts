// biome-ignore-all lint/suspicious/noTemplateCurlyInString: a formula names its fields this way
import { describe, expect, it } from "vitest";
import type { FieldDataType, FieldDefinition, FieldValue } from "../contract";
import { digitsFrom, exactFloor, exactOf, exactOver, exactRound } from "../exact-fractions";
import { compileFormula, FORMULA_FUNCTIONS, FormulaError, type FormulaFormat } from ".";

const make = (apiName: string, dataType: FieldDataType, more = {}): FieldDefinition => ({
  ...{ apiName, label: apiName, dataType, required: false, readOnly: false, unique: false },
  ...{ massUpdate: true, views: { view: true, create: true, edit: true, quickCreate: false } },
  ...more,
});
const fields = [
  make("A", "double"),
  make("B", "currency"),
  make("Big", "bigint"),
  make("Name", "text"),
  make("City", "picklist", { picklist: [{ displayValue: "İzmir", storedValue: "izm" }] }),
  make("Many", "multiselectpicklist"),
  make("Account", "lookup"),
  make("Day", "date"),
  make("At", "datetime"),
  make("On", "boolean"),
  make("Owner", "ownerlookup"),
  make("Modified_Time", "datetime"),
];
const values: Record<string, FieldValue> = {
  ...{ A: 2.5, B: 1000.1, Big: "9000", Name: "Işık Yılmaz", City: "izm", Many: ["x", "y"] },
  Account: { module: "Accounts", id: "1", name: "Mep" },
  // 1 January 01:30 in Istanbul is still the old year in UTC.
  ...{ Day: "2027-01-31", At: "2026-12-31T22:30:00.000Z", On: true, Empty: null },
  Modified_Time: "2026-06-01T09:00:00.000Z",
};
const options = { now: Date.parse("2026-12-23T08:00:00Z"), timeZone: "Europe/Istanbul" };
const result = (
  expression: string,
  dataType: FieldDataType = "double",
  more: Partial<FormulaFormat> = {},
  given = values,
) =>
  compileFormula({ dataType }, { expression, blank: "empty", ...more }, fields, "Leads").value(
    given,
    options,
  );
/** Digits as a formula writes them, without an exponent. */
const text = (value: number) => value.toFixed(9);
const refused = (expression: string, dataType: FieldDataType = "double") => {
  try {
    compileFormula({ dataType }, { expression, blank: "empty" }, fields, "Leads");
  } catch (error) {
    if (error instanceof FormulaError) return error.key;
    throw error;
  }
  return null;
};

describe("a formula", () => {
  it.each<[string, FieldValue]>([
    ["1 + 2 * 3 - 4 / 2", 5],
    ["(1 + 2) * -3", -9],
    ["10 - 3 - 2", 5],
    ["7 % 4 + .5", 3.5],
    ["${A} * ${Leads.B}", 2500.25],
    ["${Big} + 1", 9001],
    ["1.005 * 1", 1.01],
    ["1e3", 1000],
    ["Round(-3.5)", -3],
    ["Round(2.345, 1)", 2.3],
    ["Max(1, ${A}, 2) + Min(4, 3)", 5.5],
    ["Abs(-2) + Ceil(1.2) + Floor(1.8) + Sqrt(9)", 8],
    ["Base10log(1000) + Naturallog(1)", 3],
    ["Len('it''s')", 4],
    ["Find('abcabc', 'b', 2) + Find('abc', 'x')", 5],
    ["If(${A} > 2 && !(${B} < 5), 1, 2)", 1],
    ["If(Or(false, ${On}), 1, 2)", 1],
    ["Year(${At}) + Month(${At}) + Dayofmonth(${At}) + Hour(${At})", 2030],
    ["Weekday(${Day})", 1],
    ["Dayofyear(${Day})", 31],
    ["DateBetween(${At}, ${Day}, 'days')", 29],
    ["DateBetween(${Day}, Newdate(2028, 1, 30, 12, 0, 'AM'), 'years')", 0],
    ["DateBetween(${Day}, Newdate(2028, 1, 31, 12, 0, 'AM'), 'years')", 1],
    ["DateBetween(${Day}, Subdate(${Day}, 2, 'MONTH'), 'months')", -2],
    ["Datecomp(Adddate(${At}, 3, 'HOUR'), ${At})", 180],
  ])("works out %s", (expression, expected) => {
    expect(result(expression)).toBe(expected);
  });

  it("agrees with exact fractions in every function of numbers", () => {
    const { digits, amount } = digitsFrom(20261230);
    const [A, B] = ["${A}", "${B}"];
    const share = `${A} / ${B}`;
    for (let turn = 0; turn < 400; turn++) {
      const [a, b] = [amount(), amount() || 3];
      const places = digits(10);
      const quotient = exactOver(exactOf(a), exactOf(b));
      const [top, bottom] = quotient;
      const given = { ...values, A: a, B: b };
      const whole = (expression: string) =>
        // Compared inside the formula, before anything is rounded for the field.
        result(`If(${expression}, 1, 0)`, "double", {}, given);
      expect(whole(`Floor(${share}) == ${exactFloor(quotient)}`)).toBe(1);
      expect(whole(`Ceil(${share}) == ${-exactFloor([-top, bottom])}`)).toBe(1);
      expect(
        whole(`Round(${share}, ${places}) == ${text(exactRound(quotient, places, "up"))}`),
      ).toBe(1);
      expect(whole(`Round(${A}, ${places}) == ${text(exactRound(exactOf(a), places, "up"))}`)).toBe(
        1,
      );
      expect(whole(`Abs(${share}) * Abs(${B}) == Abs(${A})`)).toBe(1);
      expect(whole(`Max(${share}, ${B}) + Min(${share}, ${B}) == ${share} + ${B}`)).toBe(1);
      expect(whole(`IsNegative(${share})`)).toBe(top < 0n ? 1 : 0);
    }
  });

  it.each<[string, FieldValue]>([
    ["0.35 * 0.1", 0.04],
    ["0.29 * 1.5", 0.44],
    ["-1.005", -1.01],
    ["0 - 1.005", -1.01],
    ["(0.01 + 0.06) / 2", 0.04],
    ["1.15 * 8.7", 10.01],
    // A hair below the half stays below it.
    ["1000000.004999999 * 1", 1_000_000],
    ["1 / 3 * 3 - 1", 0],
    ["Floor(0.1 * 3 * 10) + Floor(1 / 3 * 3)", 4],
    ["If(0.1 + 0.2 == 0.3 && 1 / 3 * 3 == 1, 1, 2)", 1],
    ["If(0.1 * 3 <= 0.3 && 0.3 < 0.1 + 0.2 + 0.000000001, 1, 2)", 1],
    ["1 % 0.1 * 100 + -7 % 4", -3],
    ["Floor(Abs(1 / 3) * 3)", 1],
    ["If(Max(1 / 3, 0) * 3 == 1, 1, 0)", 1],
    ["If(Min(-1 / 3, 0) * -3 == 1, 1, 0)", 1],
    ["Abs(-1 / 3) * 3 / 200", 0.01],
    ["Ceil(1 / 3 * 3) + Floor(-1 / 3 * 3)", 0],
    ["Round(1 / 3 * 4.5) + Round(-1 / 3 * 4.5)", 1],
    ["Round(100000.00499999999, 2)", 100_000],
    ["If(IsPositive(1 / 3 - 0.3333333333333333333333), 1, 0)", 1],
    ["If(IsNegative(0.1 + 0.2 - 0.3) || IsPositive(0.1 + 0.2 - 0.3), 1, 0)", 0],
    ["Len(Substring('abcdef', 1 / 3 * 3 + 1, 0.1 * 3 * 10))", 3],
    ["2 / 3", 0.67],
    ["-2 / 3", -0.67],
    ["5 / 0", null],
    ["5.5 % 0", null],
    ["1e300 * 1e300", null],
    ["900000000000.5 + 0.005", 900_000_000_000.51],
  ])("counts in decimals: %s", (expression, expected) => {
    expect(result(expression)).toBe(expected);
  });

  it("writes the decimal a calculation came to into a text", () => {
    expect(result("Tostring(0.1 + 0.2) + ' ' + Concat(1.1 * 1.1)", "text")).toBe("0.3 1.21");
  });

  it.each<[string, FieldDataType, FieldValue]>([
    ["Upper(${Name}) + '-' + Lower('IĞDIR')", "text", "IŞIK YILMAZ-ığdır"],
    ["Concat(${City}, ' ', ${Many}, ' ', ${Account}, ' ', ${A})", "text", "İzmir x;y Mep 2.5"],
    ["Substring(${Name}, 1, 4) + Trim('  a ')", "text", "Işıka"],
    ["Replace('a-b-c', '-', '+')", "text", "a+b+c"],
    [
      "Tostring(${At}) + ' ' + Timepart(${At}) + Dayofweek(${Day})",
      "text",
      "2027-01-01 01:30 01:30Sunday",
    ],
    ["Adddate(${Day}, 1, 'MONTH')", "date", "2027-02-28"],
    ["Datepart(${At})", "date", "2027-01-01"],
    ["${At}", "date", "2027-01-01"],
    ["Newdate(2027, 1, 1, 1, 30, 'AM')", "datetime", "2026-12-31T22:30:00.000Z"],
    ["FromTimestamp(Timestamp(${At}))", "datetime", "2026-12-31T22:30:00.000Z"],
    ["Now()", "datetime", "2026-06-01T09:00:00.000Z"],
    ["${Day} > ${At}", "boolean", true],
    [
      "Contains(${Name}, 'Yıl') && Startswith(${Name}, 'I') && Endswith(${Name}, 'z')",
      "boolean",
      true,
    ],
    ["CaseInsensitiveEquals('ISPARTA', 'ısparta')", "boolean", true],
    ["Not(IsEmpty(${Name})) && IsPositive(1) && IsNegative(-1)", "boolean", true],
  ])("works out %s as %s", (expression, dataType, expected) => {
    expect(result(expression, dataType)).toBe(expected);
  });

  it("takes the clock instead of the last save when it refreshes by itself", () => {
    expect(result("Now()", "datetime", { autoRefresh: true })).toBe("2026-12-23T08:00:00.000Z");
  });

  it("is empty with an empty field, or counts the field as nothing", () => {
    const empty = { ...values, A: null, Name: null, On: null };
    expect(result("${A} + 5", "double", {}, empty)).toBeNull();
    expect(result("${A} + 5", "double", { blank: "zero" }, empty)).toBe(5);
    expect(result("Len(${Name})", "double", { blank: "zero" }, empty)).toBe(0);
    // Only the branch that is taken takes part.
    expect(result("If(IsEmpty(${A}), 0, ${A})", "double", {}, empty)).toBe(0);
    expect(result("If(IsEmpty(${A}), 7, ${A})", "double", { blank: "zero" }, empty)).toBe(7);
    expect(result("If(${On}, 1, 2)", "double", {}, empty)).toBe(2);
  });

  it("gives nothing instead of a number nobody can show", () => {
    expect(result("1 / 0")).toBeNull();
    expect(result("Sqrt(-1)")).toBeNull();
    expect(result("1e200 * 1e200")).toBeNull();
    expect(result("9e15 * 9")).toBeNull();
    expect(result("Adddate(${Day}, 500, 'YEAR')", "date")).toBeNull();
  });

  it("names what is wrong", () => {
    expect(refused(" ")).toBe("formulaEmpty");
    expect(refused("1 +")).toBe("formulaEnd");
    expect(refused("1 ; 2")).toBe("formulaSyntax");
    expect(refused("1 2")).toBe("formulaSyntax");
    expect(refused("'open")).toBe("formulaSyntax");
    expect(refused("${Nope}")).toBe("formulaField");
    expect(refused("${Accounts.A}")).toBe("formulaField");
    expect(refused("${Owner}", "text")).toBe("formulaField");
    expect(refused("Nope(1)")).toBe("formulaFunction");
    expect(refused("Len()")).toBe("formulaArguments");
    expect(refused("Len('a', 'b')")).toBe("formulaArguments");
    expect(refused("Len(1)")).toBe("formulaValue");
    expect(refused("1 + 'a'")).toBe("formulaValue");
    expect(refused("${Day} + ${Day}")).toBe("formulaValue");
    expect(refused("If(true, 1, 'a')")).toBe("formulaValue");
    expect(refused("Adddate(${Day}, 1, 'DECADE')", "date")).toBe("formulaUnit");
    expect(refused("'a'")).toBe("formulaReturn");
    expect(refused("1".repeat(5001))).toBe("formulaTooLong");
    expect(refused(`${"(".repeat(60)}1${")".repeat(60)}`)).toBe("formulaTooDeep");
    expect(refused(`${"-".repeat(60)}1`)).toBe("formulaTooDeep");
  });

  it.each(["constructor", "__proto__", "toString", "eval", "process.exit(1)", "`a`", "a=>a"])(
    "runs nothing of %s",
    (text) => {
      for (const expression of [text, `${text}()`, `\${${text}}`])
        expect(refused(expression), expression).not.toBeNull();
    },
  );

  it("stays cheap however it is written", () => {
    expect(result(`1${"+1".repeat(299)}`)).toBe(300);
    expect(refused(`1${"+1".repeat(2400)}`)).toBe("formulaTooDeep");
    // Text that would double at every step.
    const grow = Array.from({ length: 40 }).reduce<string>(
      (inner) => `Replace(${inner}, 'a', 'aa')`,
      "'a'",
    );
    expect(result(`Len(${grow})`)).toBeNull();
    const formula = compileFormula(
      { dataType: "double" },
      { expression: "If(${A} > 2, Round(${A} * ${B} / 3, 2), Len(${Name}))", blank: "empty" },
      fields,
    );
    const start = performance.now();
    for (let n = 0; n < 50_000; n++) formula.value(values, options);
    expect(performance.now() - start).toBeLessThan(1500);
  });

  it("offers each function with a usage that names it", () => {
    for (const { name, usage } of FORMULA_FUNCTIONS)
      expect(usage.startsWith(`${name}(`)).toBe(true);
  });
});
