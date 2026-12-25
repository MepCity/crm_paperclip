import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The texts the code itself reads: English names it compares and translates, and the few places
 * that need both languages at once. The browser gets these with the code; of the whole catalogs it
 * gets only the language of the person (ADR 0014). The build works them out from the source.
 */

type Tree = { [key: string]: string | Tree };
type Language = "en" | "tr";
export type SourceTexts = Record<Language, Tree>;

const web = fileURLToPath(new URL(".", import.meta.url));
const core = join(web, "../../packages/core/src");
const target = join(web, "src/i18n/generated");

/** Texts of whole parts looked up by a computed key, in both languages: menus found by either. */
const WHOLE_PARTS = ["shell", "setup", "commands"];
/** Large, and never read by the code as a name: `error-language.ts` asks the shown catalog. */
const NEVER_SOURCE = "serverErrors.";

/** The parts in the order of `english.ts`: the first key of a text depends on it. */
function catalogOf(language: Language): Tree {
  const order = readFileSync(join(web, "src/i18n/english.ts"), "utf8").matchAll(
    /^ {2}(\w+): \1En,$/gm,
  );
  return Object.fromEntries(
    [...order].map(([, name = ""]) => [
      name,
      JSON.parse(readFileSync(join(web, "messages", language, `${name}.json`), "utf8")),
    ]),
  );
}

function sources(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\.|\.d\.ts$|(^|\/)generated\//.test(name))
    .map((name) => join(folder, name));
}

const IMPORTS =
  /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*"(?:(?:@\/i18n|\.|\.\.\/i18n)\/catalogs|#catalog-source)"/g;
const READ = /(?<!typeof\s)(?<![.\w"'])(english|turkish)\b(?!\s*:)/g;
const STEP = /\s*(?:\??\.\s*([A-Za-z_$][\w$]*)|\[\s*"([^"]+)"\s*\])/y;

/** Files that read `english` or `turkish` without naming the part they read: nobody can tell which. */
export function unnamedReads(file: string, source: string): string[] {
  return readsOf(source).flatMap(({ path, line }) => (path.length ? [] : [`${file}:${line}`]));
}

function readsOf(source: string) {
  const names = [...source.matchAll(IMPORTS)].flatMap((match) => match[1]?.split(/[\s,]+/) ?? []);
  if (!names.includes("english") && !names.includes("turkish")) return [];
  const code = source
    .replace(IMPORTS, (text) => text.replace(/[^\n]/g, " "))
    .replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, (text) => text.replace(/[^\n]/g, " "));
  return [...code.matchAll(READ)].flatMap((match) => {
    const name = match[1] ?? "";
    if (!names.includes(name)) return [];
    const path: string[] = [];
    STEP.lastIndex = match.index + name.length;
    for (let step = STEP.exec(code); step; step = STEP.exec(code)) {
      path.push(step[1] ?? step[2] ?? "");
    }
    const line = code.slice(0, match.index).split("\n").length;
    return [{ language: (name === "english" ? "en" : "tr") as Language, path, line }];
  });
}

export function sourceTexts(): SourceTexts {
  const catalogs = { en: catalogOf("en"), tr: catalogOf("tr") };
  /** Every English text by key, and by text the first key: how `useCatalogText` finds it. */
  const texts = new Map<string, string>();
  const firstKeys = new Map<string, string>();
  const walk = (tree: Tree, prefix: string) => {
    for (const [name, value] of Object.entries(tree)) {
      const key = prefix ? `${prefix}.${name}` : name;
      if (typeof value !== "string") walk(value, key);
      else {
        texts.set(key, value);
        if (!firstKeys.has(value)) firstKeys.set(value, key);
      }
    }
  };
  walk(catalogs.en, "");
  const isSource = (key: string) => !key.startsWith(NEVER_SOURCE);
  const kept = { en: new Set<string>(), tr: new Set<string>() };
  const keep = (language: Language, part: string) => {
    if (texts.has(part)) {
      if (isSource(part)) kept[language].add(part);
      return;
    }
    for (const key of texts.keys())
      if (key.startsWith(`${part}.`) && isSource(key)) kept[language].add(key);
  };
  for (const part of WHOLE_PARTS) {
    keep("en", part);
    keep("tr", part);
  }
  for (const file of [...sources(join(web, "src")), ...sources(core)]) {
    const source = readFileSync(file, "utf8");
    // Names the server or a definition holds as English text, translated where they are shown.
    for (const [, text = ""] of source.matchAll(/"([^"\n]{2,})"/g)) {
      const key = firstKeys.get(text);
      if (key && isSource(key)) kept.en.add(key);
    }
    for (const { language, path } of readsOf(source)) {
      let node: string | Tree | undefined = catalogs[language];
      const found: string[] = [];
      for (const name of path) {
        if (typeof node !== "object" || !Object.hasOwn(node, name)) break;
        node = node[name];
        found.push(name);
      }
      if (found.length) keep(language, found.join("."));
    }
    // A translator for one certain language, whatever the interface shows, or one that is handed
    // over: definitions ask for their English texts while the files are read.
    if (!/\btranslator\(|\benglishCrm\b|\benglishT\b|\bCrmTranslate\b/.test(source)) continue;
    const both = /\btranslator\((?!"en"|language\))/.test(source);
    const parts = [
      ...[...source.matchAll(/"([\w-]+(?:\.[\w-]+)+)"/g)].map((match) => match[1] ?? ""),
      ...[...source.matchAll(/`([\w-]+(?:\.[\w-]+)*)\.\$\{/g)].map((match) => match[1] ?? ""),
    ];
    for (const part of parts) {
      keep("en", part);
      if (both) keep("tr", part);
    }
  }
  // The same text may stand under several keys; the first one is the one it is found by.
  for (const key of [...kept.en]) {
    const first = firstKeys.get(texts.get(key) ?? "");
    if (first) kept.en.add(first);
  }
  const pick = (tree: Tree, keys: ReadonlySet<string>, prefix = ""): Tree =>
    Object.fromEntries(
      Object.entries(tree).flatMap(([name, value]): [string, string | Tree][] => {
        const key = prefix ? `${prefix}.${name}` : name;
        if (typeof value === "string") return keys.has(key) ? [[name, value]] : [];
        const part = pick(value, keys, key);
        return Object.keys(part).length ? [[name, part]] : [];
      }),
    );
  return { en: pick(catalogs.en, kept.en), tr: pick(catalogs.tr, kept.tr) };
}

/** Writes the texts where the browser's `catalog-source` takes them from. */
export function writeSourceTexts(): void {
  mkdirSync(target, { recursive: true });
  for (const [language, tree] of Object.entries(sourceTexts())) {
    const file = join(target, `source-${language}.json`);
    const text = JSON.stringify(tree);
    if (!existsSync(file) || readFileSync(file, "utf8") !== text) writeFileSync(file, text);
  }
}
