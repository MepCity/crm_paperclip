import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { sourceTexts, unnamedReads } from "../../source-texts";
import { english } from "./english";
import { turkish } from "./turkish";

type Tree = { [key: string]: string | Tree };
const source = fileURLToPath(new URL("..", import.meta.url));
const texts = sourceTexts();

/** Every text by key, in the order of the catalog. */
function leaves(tree: Tree, prefix = ""): [string, string][] {
  return Object.entries(tree).flatMap(([name, value]): [string, string][] =>
    typeof value === "string" ? [[`${prefix}${name}`, value]] : leaves(value, `${prefix}${name}.`),
  );
}
const firstKeys = (tree: Tree) => {
  const keys = new Map<string, string>();
  for (const [key, text] of leaves(tree)) if (!keys.has(text)) keys.set(text, key);
  return keys;
};

it("names every text the code reads, so the browser has it in the other language too", () => {
  // These walk through whatever is there, or run on the server only.
  const free = ["lib/page-language.ts", "lib/records/catalog-text.ts"];
  const unnamed = readdirSync(source, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\.|^i18n\/catalogs\.ts$/.test(name))
    .filter((name) => !free.includes(name))
    .flatMap((name) => unnamedReads(name, readFileSync(join(source, name), "utf8")));
  expect(unnamed).toEqual([]);
  const reads = `import { english } from "@/i18n/catalogs";\nconst all = [english];`;
  expect(unnamedReads("some.ts", reads)).toEqual(["some.ts:2"]);
  expect(unnamedReads("some.ts", reads.replace("[english]", "english.shell"))).toEqual([]);
});

it("finds a text by the same key as the whole catalog does", () => {
  const whole = firstKeys(english);
  for (const [text, key] of firstKeys(texts.en)) expect(whole.get(text), text).toBe(key);
});

it("keeps what is compared, searched or shown in both languages", () => {
  const keys = { en: new Map(leaves(texts.en)), tr: new Map(leaves(texts.tr)) };
  const wanted = [
    ...leaves(english.metadata.fields, "metadata.fields."),
    ...leaves(english.metadata.countries, "metadata.countries."),
    ...leaves(english.shell, "shell."),
    ...leaves(english.commands, "commands."),
    ...leaves(english.setup, "setup."),
  ].map(([key]) => key);
  for (const key of wanted) {
    expect(keys.en.has(key), key).toBe(true);
    expect(keys.tr.has(key), key).toBe(true);
  }
  // Only a small part goes along with the code.
  expect(keys.en.size).toBeLessThan(leaves(english).length / 3);
});

it("shows the language of the person while the browser has no other", async () => {
  vi.resetModules();
  vi.doMock("./generated/source-en.json", () => ({ default: texts.en }));
  vi.doMock("./generated/source-tr.json", () => ({ default: texts.tr }));
  vi.doMock("#catalog-source", () => import("./catalog-source.browser"));
  const browser = await import("./catalog-source.browser");
  const { translator } = await import("./catalogs");
  // Definitions ask for English texts while the files are read, before a language is there.
  const [en, tr] = [translator("en"), translator("tr")];
  expect(en("shell.home")).toBe(english.shell.home);
  await browser.pendingTexts("tr");
  expect(browser.pendingTexts("tr")).toBeNull();
  expect(tr("recordUi.form.noAccess")).toBe(turkish.recordUi.form.noAccess);
  expect(tr("common.selected", { count: 2 })).toBe("2 kayıt seçildi");
  expect(en("shell.home")).toBe(english.shell.home);
  // An English text that did not come along: better the person's language than an error.
  const left = leaves(english).find(([key]) => !leaves(texts.en).some(([name]) => name === key));
  const key = left?.[0] ?? "";
  expect(en(key)).toBe(new Map(leaves(turkish)).get(key));
  await browser.pendingTexts("en");
  expect(en(key)).toBe(left?.[1]);
  vi.doUnmock("#catalog-source");
});
