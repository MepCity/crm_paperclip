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

it("keeps texts that differ from a secret only in their backslashes", () => {
  const mask = secretMask({ key: "A\\B", region: "AB", path: "xA\\\\B" });
  expect(mask.arguments()).toEqual({ key: "•••", region: "AB", path: "x•••" });
  const result = { AB: 1, ABC: 2, "A/B": 3, "A\nB": 4 };
  expect(mask.value(result)).toEqual(result);
  expect(mask.value(JSON.stringify({ region: "AB", key: "A\\B" }))).toBe(
    '{"region":"AB","key":"•••"}',
  );
  const plain = secretMask({ token: "new" });
  expect(plain.value("C:\\new \\\\new n\\ew")).toBe("C:\\••• \\\\••• n\\ew");
  expect(secretMask({ token: "a\nb c" }).value("anb c, a\nb c")).toBe("anb c, •••");
});

it.each(["abc\\", "abc\\\\", "\\abc", 'a\\"b\\'])("leaves no backslash of %s", (password) => {
  const mask = secretMask({ password });
  let written = password;
  for (let depth = 0; depth < 5; depth++) {
    expect(mask.value(`${written} x`), written).toBe("••• x");
    expect(mask.value(written), written).toBe("•••");
    written = JSON.stringify(written).slice(1, -1);
  }
});

it("finds a secret in JSON of any depth, and nothing that only resembles it", () => {
  let seed = 11;
  const random = (below: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % below;
  };
  const signs = ["a", "b", "n", "\\", '"', "\n"];
  const some = (length: number) => Array.from({ length }, () => signs[random(6)]).join("");
  const deeper = (text: string) => JSON.stringify(text).slice(1, -1);
  let kept = 0;
  for (let round = 0; round < 20_000; round++) {
    const password = some(3 + random(4));
    // Blanks are no secret, and any run of three or more backslashes counts as one of them.
    if (!password.trim() || /^\\+$/.test(password)) continue;
    const mask = secretMask({ password });
    const forms = [password];
    for (let depth = 0; depth < 4; depth++) forms.push(deeper(forms.at(-1) as string));
    const form = forms[random(5)] as string;
    expect(mask.value(`x ${form} y ${form}`), JSON.stringify([password, form])).toBe("x ••• y •••");
    const other = some(3 + random(6));
    // A quote may stand without its backslash, as code in other quotes writes it.
    if (password.includes('"') || forms.some((form) => other.includes(form))) continue;
    kept++;
    expect(mask.value(other), JSON.stringify([password, other])).toBe(other);
  }
  expect(kept).toBeGreaterThan(5_000);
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
