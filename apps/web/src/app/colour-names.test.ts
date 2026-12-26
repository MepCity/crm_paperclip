import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const sources = readdirSync(root, { recursive: true, encoding: "utf8" });
const read = (name: string) => readFileSync(join(root, name), "utf8");

const roles =
  "accent|background|bg|border|card|danger|destructive|error|foreground|info|input|link|muted|popover|primary|ring|secondary|subtle|success|surface|text|warning";
const utility = new RegExp(
  `(?<![\\w-])(?:bg|text|border|ring|divide|fill|stroke|outline|decoration|caret)-((?:${roles})(?:-[a-z]+)*)(?:/\\d+)?(?![\\w-])`,
  "g",
);

/** An unknown colour name produces no style at all: a window without background, a plain label. */
it("uses only colour names the theme defines", () => {
  const theme = /@theme inline \{([\s\S]*?)\n\}/.exec(read("app/globals.css"))?.[1] ?? "";
  const known = new Set([...theme.matchAll(/--color-([a-z0-9-]+):/g)].map(([, name]) => name));
  const unknown = sources
    .filter((name) => name.endsWith(".tsx") && !name.endsWith(".test.tsx"))
    .flatMap((name) =>
      [...read(name).matchAll(utility)]
        .filter(([, colour]) => !known.has(colour))
        .map(([used]) => `${name}: ${used}`),
    );
  expect(known.size).toBeGreaterThan(50);
  expect(unknown).toEqual([]);
});
