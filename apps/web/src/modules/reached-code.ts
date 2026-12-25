import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

/** For tests about what a page brings to the browser; paths are named from this folder. */
export const SOURCE = resolve("apps/web/src");
const isFile = (path: string) => existsSync(path) && statSync(path).isFile();
const fileOf = (path: string) =>
  [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`, `${path}/index.tsx`].find(isFile);
const coreExports = JSON.parse(readFileSync(resolve("packages/core/package.json"), "utf8"))
  .exports as Record<string, unknown>;

/** What a file imports by name; what it loads later with `import()` and types are left out. */
const importsOf = (source: string): string[] =>
  [
    ...source.matchAll(/^(?:import|export)\s+(?!type\b)[^;"]*?from\s+"([^"]+)"/gm),
    ...source.matchAll(/^import\s+"([^"]+)"/gm),
  ].map(([, name]) => name as string);

function resolved(name: string, file: string): string | undefined {
  if (name.startsWith("@/")) return fileOf(join(SOURCE, name.slice(2)));
  if (name.startsWith(".")) return fileOf(join(dirname(file), name));
  if (!name.startsWith("@crm/core")) return undefined;
  const target = coreExports[name.replace("@crm/core", ".")];
  return typeof target === "string" ? fileOf(resolve("packages/core", target)) : undefined;
}

/**
 * The files an entry reaches, by who brings them: all of them, and those that run in the browser.
 * The bundler sends every client file an entry reaches, also those the page does not draw.
 */
export function reachedCode(entry: string) {
  const all = new Map<string, string | null>();
  const browser = new Map<string, string | null>();
  /** Modules of the server runtime that browser code names; the bundler ships stand-ins. */
  const nodeModules: string[] = [];
  const seen = new Set<string>();
  const visit = (file: string, parent: string | null, client: boolean) => {
    const source = readFileSync(file, "utf8");
    const inBrowser = client || /^"use client"/m.test(source.slice(0, 400));
    const key = `${inBrowser} ${file}`;
    if (seen.has(key) || /^"use server"/.test(source)) return;
    seen.add(key);
    if (!all.has(file)) all.set(file, parent);
    if (inBrowser && !browser.has(file)) browser.set(file, parent);
    for (const name of importsOf(source)) {
      const next = resolved(name, file);
      if (next) visit(next, file, inBrowser);
      else if (inBrowser && name.startsWith("node:"))
        nodeModules.push(`${name} <- ${way(browser, file)}`);
    }
  };
  visit(join(SOURCE, entry), null, false);
  return { all, browser, nodeModules };
}

function way(from: ReadonlyMap<string, string | null>, file: string): string {
  const names: string[] = [];
  for (let at: string | null | undefined = file; at; at = from.get(at))
    names.push(relative(SOURCE, at));
  return names.join(" <- ");
}

/** How the wanted files come along, as `file <- importer <- entry`; empty when none does. */
export const waysTo = (
  from: ReadonlyMap<string, string | null>,
  wanted: (path: string) => boolean,
): string[] =>
  [...from.keys()].filter((file) => wanted(relative(SOURCE, file))).map((file) => way(from, file));
