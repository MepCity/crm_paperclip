import { expect, it } from "vitest";
import { commandKeysSchema, keysClash, shortcutKey, showKeys } from "./model";

it("reads one to three letters or digits, whatever keyboard they are typed on", () => {
  expect([..."IİıiŞğ7"].map(shortcutKey)).toEqual(["i", "i", "i", "i", "ş", "ğ", "7"]);
  for (const key of ["Shift", "Enter", "/", " ", "ArrowUp"]) expect(shortcutKey(key)).toBeNull();
  expect(commandKeysSchema.parse({ keys: "G t" })).toEqual({ keys: "gt" });
  expect(commandKeysSchema.parse({ keys: null })).toEqual({ keys: null });
  for (const keys of ["", "abcd", "a+", "⌘k"])
    expect(commandKeysSchema.safeParse({ keys }).success).toBe(false);
  expect(showKeys("gt1")).toBe("G T 1");
});

it("knows shortcuts that would get in each other's way", () => {
  expect(keysClash("c", "cc")).toBe(true);
  expect(keysClash("acc", "cc")).toBe(true);
  expect(keysClash("ca", "cc")).toBe(false);
});
