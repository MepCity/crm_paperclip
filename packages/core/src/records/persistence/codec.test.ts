import { expect, it } from "vitest";
import { decodeValue, encodeValue } from "./codec";

const roundTrip = (value: unknown) => decodeValue(JSON.parse(encodeValue(value)));

it("keeps ordinary JSON readable", () => {
  const value = { id: "1", fields: { Amount: 12.5, Tag: null, Rows: [{ a: true }] } };
  expect(encodeValue(value)).toBe(JSON.stringify(value));
  expect(roundTrip(value)).toEqual(value);
});

it.each([
  ["date", new Date("2026-03-29T00:30:00.123Z")],
  ["invalid date", new Date(Number.NaN)],
  ["bigint", 6000000000000000001n],
  ["undefined member", { a: undefined, b: null }],
  ["negative zero", -0],
  ["not a number", Number.NaN],
  ["infinity", Number.NEGATIVE_INFINITY],
  ["precise number", 0.1 + 0.2],
  ["largest number", Number.MAX_VALUE],
  ["set", new Set(["b", "a"])],
  ["map", new Map<unknown, unknown>([[1n, new Date(0)]])],
  ["bytes", new Uint8Array([0, 255, 10])],
  ["NUL character", "a\0b"],
  ["unpaired surrogate", "x\ud83d"],
  ["emoji and Turkish text", "İğne 🎯 ıüş"],
  ["reserved key", { $crm: "date", v: "not a date" }],
  ["unstorable key", { "a\0": 1 }],
])("restores a %s exactly", (_name, value) => {
  const text = encodeValue({ value });
  expect(text).not.toContain("\\u0000");
  expect(text).not.toMatch(/\\ud[89a-f]/);
  expect(roundTrip({ value })).toStrictEqual({ value });
});

it("refuses a value it could not restore", () => {
  expect(() => encodeValue({ run: () => 1 })).toThrow("cannot be stored");
  expect(() => encodeValue(new (class Money {})())).toThrow("cannot be stored");
});
