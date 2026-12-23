import { expect, it } from "vitest";
import { storedValue, typedValue, type VariableType } from "./model";

it("stores a value in one form and refuses what does not fit its type", () => {
  const cases: [VariableType, unknown, string | null | undefined][] = [
    ["text", " Ada ", "Ada"],
    ["text", "a\nb", undefined],
    ["text", "x".repeat(256), undefined],
    ["text", "", null],
    ["textarea", "a\nb", "a\nb"],
    ["integer", "007", "7"],
    ["integer", 12.5, undefined],
    ["integer", "1234567890", undefined],
    ["long", "123456789012345678", "123456789012345678"],
    ["long", "12.0", undefined],
    ["decimal", "12,5", undefined],
    ["decimal", 12.5, "12.5"],
    ["percent", "18", "18"],
    ["currency", "1e5", undefined],
    ["date", "2026-02-29", undefined],
    ["date", "2026-02-28", "2026-02-28"],
    ["datetime", "2026-07-01T10:00:00+03:00", "2026-07-01T07:00:00.000Z"],
    ["datetime", "2026-07-01", undefined],
    ["checkbox", true, "true"],
    ["checkbox", "yes", undefined],
    ["email", "ada@example.test", "ada@example.test"],
    ["email", "ada@", undefined],
    ["phone", "+90 (312) 000 00 00", "+90 (312) 000 00 00"],
    ["phone", "call me", undefined],
    ["url", "https://example.test/a", "https://example.test/a"],
    ["url", "javascript:alert(1)", undefined],
    ["text", { a: 1 }, undefined],
  ];
  for (const [type, raw, stored] of cases)
    expect(storedValue(type, raw), `${type} ${JSON.stringify(raw)}`).toBe(stored);
});

it("gives code numbers and yes/no as such", () => {
  expect(typedValue({ type: "percent", value: "12.5" })).toBe(12.5);
  expect(typedValue({ type: "checkbox", value: null })).toBe(false);
  expect(typedValue({ type: "long", value: "123456789012345678" })).toBe("123456789012345678");
  expect(typedValue({ type: "text", value: null })).toBeNull();
});
