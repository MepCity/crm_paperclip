import { expect, it } from "vitest";
import { CUT } from "./secret-text";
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
  for (const secret of [
    "0123",
    "1.50",
    123.45,
    'a"b',
    "C:\\new\\",
    "one\ntwo\t3",
    "x\u0001y/z",
    "\\\\\\\\",
    "\u0007ab\\",
    "ab\ud800cd",
  ]) {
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

it("hides a secret with characters that cannot be stored", () => {
  const password = "hor\u0000se\u0000battery";
  const mask = secretMask({ password });
  for (const written of [password, JSON.stringify({ password }), JSON.stringify([password])]) {
    const shown = String(mask.value(`a ${written} b`));
    expect(shown).toContain("•••");
    expect(shown).not.toMatch(/hor|se|battery/);
  }
});

it("hides what a cut has left of a secret, however it is written", () => {
  const password = 'correct"horse\nbattery';
  const mask = secretMask({ password });
  for (const written of [password, JSON.stringify(password).slice(1, -1)])
    for (let length = 1; length < written.length; length++)
      expect(mask.value(`xyz ${written.slice(0, length)}${CUT}: again`)).toBe("xyz …: again");
  expect(mask.value(`xyz ${password}${CUT}`)).toBe("xyz •••…");
  expect(mask.value(`nothing${CUT}`)).toBe("nothing…");
  expect(secretMask({}).value(`nothing${CUT}`)).toBe("nothing…");
});

it("hides very long secrets, and many of them, without delay", () => {
  const long = Array.from({ length: 40_000 }, (_, i) => (i * 7919).toString(36)).join("");
  const same = "a".repeat(40_000);
  const mask = secretMask({ password: long, token: same, secret: `${same}b` });
  const started = performance.now();
  expect(mask.value(`x ${long} y ${JSON.stringify(long)}`)).toBe('x ••• y "•••"');
  expect(mask.value(`x ${same}b ${"a".repeat(39_000)}${CUT}`)).toBe("x ••• …");
  expect(mask.arguments()).toEqual({ password: "•••", token: "•••", secret: "•••" });
  expect(performance.now() - started).toBeLessThan(2_000);
});
