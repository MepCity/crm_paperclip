import { expect, it } from "vitest";
import { sameValue } from "./same-value";

it("ignores key order at every depth but not values, array order or missing keys", () => {
  expect(sameValue({ a: 1, b: [{ c: 2, d: 3 }] }, { b: [{ d: 3, c: 2 }], a: 1 })).toBe(true);
  expect(sameValue({ a: 1 }, { a: 2 })).toBe(false);
  expect(sameValue([1, 2], [2, 1])).toBe(false);
  expect(sameValue({ a: null }, {})).toBe(false);
});
