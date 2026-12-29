import { expect, it } from "vitest";
import { secretMask } from "./values";

it.each([
  ["a number", 123456, "pin 123456.", "pin •••."],
  ["a negative number", -42.5, "at -42.5", "at •••"],
  ["three letters", "xyz", "PINxyz1", "PIN•••1"],
  ["two digits as text", "07", "PIN07 of 1070", "PIN••• of 1070"],
  ["one digit", 7, "7/17", "•••/17"],
])("hides %s wherever a run leaves it", (_, password, written, hidden) => {
  const mask = secretMask({ password, note: written });
  expect(mask.arguments()).toEqual({ password: "•••", note: hidden });
  expect(mask.value([password, { deep: password }, written])).toEqual([
    "•••",
    { deep: "•••" },
    hidden,
  ]);
});

it("hides a secret that changes between text and number", () => {
  expect(secretMask({ pin: 1, token: "0123" }).value(123)).toBe("•••");
  expect(secretMask({ token: 9876 }).value("9876")).toBe("•••");
});

it("hides a secret in every form that it can be written in", () => {
  const forms = (secret: string | number) => {
    const words = [String(secret), String(Number(secret))].filter((word) => word !== "NaN");
    return words.flatMap((word) => {
      const once = JSON.stringify({ password: word });
      const twice = JSON.stringify({ log: once });
      return [`so ${word} it is`, once, twice, JSON.stringify([twice])];
    });
  };
  for (const secret of ["0123", "1.50", 123.45, 'a"b', "C:\\new\\", "one\ntwo\t3", "x\u0001y/z"]) {
    const mask = secretMask({ password: secret });
    for (const written of forms(secret)) {
      const shown = String(mask.value(written));
      expect(shown, written).toContain("•••");
      for (const word of [String(secret), String(Number(secret))])
        for (const form of [word, JSON.stringify(word).slice(1, -1)])
          expect(shown, written).not.toContain(form);
    }
    expect(mask.value({ [String(secret)]: 1 })).toEqual({ "•••": 1 });
  }
  expect(secretMask({ password: "0123" }).value("the number 123, not 1234")).toBe(
    "the number •••, not •••4",
  );
});

it("keeps everything else, also with an empty or missing secret", () => {
  const value = { count: 12, on: true, off: false, none: null, text: "a table for ab 12.5" };
  for (const password of ["", " ", null, undefined, true, "a1"])
    expect(secretMask({ password }).value(value)).toEqual(value);
  expect(secretMask({ password: "le" }).value("a table, le")).toBe("a table, •••");
  expect(secretMask({ password: "•" }).value("• and •")).toBe("••• and •••");
});
