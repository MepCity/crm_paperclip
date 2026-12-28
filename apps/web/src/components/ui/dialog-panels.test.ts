import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
const read = (pattern: string) =>
  globSync(pattern, { cwd: root }).map((file) => readFileSync(`${root}/${file}`, "utf8"));

test("the overlay places a dialog; the class of a panel never moves it", () => {
  const names = new Set(
    read("**/*.tsx").flatMap((source) =>
      [...source.matchAll(/panelClassName="([a-z-]+-panel)"/g)].map(([, name]) => name),
    ),
  );
  expect(names.size).toBeGreaterThan(3);
  const rules = read("**/*.css").flatMap((source) => [
    ...source.matchAll(/^\.([a-z-]+) \{([^}]*)\}/gm),
  ]);
  const moved = rules.filter(
    ([, name, body]) => names.has(name) && /^\s*(transform|top|left|position):/m.test(body ?? ""),
  );
  expect(moved.map(([, name]) => name)).toEqual([]);
});
