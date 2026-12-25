import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parse } from "@babel/parser";

/** For tests about what a page brings to the browser; paths are named from this folder. */
export const SOURCE = resolve("apps/web/src");
const isFile = (path: string) => existsSync(path) && statSync(path).isFile();
const fileOf = (path: string) =>
  [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`, `${path}/index.tsx`].find(isFile);
const workspaceExports = new Map(
  ["core", "db"].map((pkg) => [
    pkg,
    JSON.parse(readFileSync(resolve(`packages/${pkg}/package.json`), "utf8")).exports as Record<
      string,
      unknown
    >,
  ]),
);

function dynamicImports(node: unknown, names: string[]) {
  if (Array.isArray(node)) {
    for (const child of node) dynamicImports(child, names);
  } else if (node && typeof node === "object" && "type" in node) {
    if (node.type === "ImportExpression" && "source" in node) {
      const source = node.source as
        | { type: "StringLiteral"; value: string }
        | {
            type: "TemplateLiteral";
            expressions: unknown[];
            quasis: { value: { cooked: string | null } }[];
          };
      if (source.type === "StringLiteral") names.push(source.value);
      else if (source.type === "TemplateLiteral" && !source.expressions.length) {
        const name = source.quasis[0]?.value.cooked;
        if (name) names.push(name);
      }
    }
    for (const child of Object.values(node)) dynamicImports(child, names);
  }
}

function readImports(file: string) {
  const imports: string[] = [];
  const dynamic: string[] = [];
  if (!/\.[cm]?tsx?$/.test(file)) return { imports, dynamic, client: false, server: false };
  const { program } = parse(readFileSync(file, "utf8"), {
    sourceType: "module",
    plugins: file.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"],
    createImportExpressions: true,
  });
  for (const node of program.body) {
    if (node.type === "ImportDeclaration" && node.importKind === "value") {
      if (
        !node.specifiers.length ||
        node.specifiers.some((specifier) =>
          specifier.type === "ImportSpecifier" ? specifier.importKind === "value" : true,
        )
      )
        imports.push(node.source.value);
    } else if (node.type === "ExportNamedDeclaration" && node.exportKind === "value") {
      if (
        node.source &&
        (!node.specifiers.length ||
          node.specifiers.some((specifier) =>
            specifier.type === "ExportSpecifier" ? specifier.exportKind === "value" : true,
          ))
      )
        imports.push(node.source.value);
    } else if (node.type === "ExportAllDeclaration" && node.exportKind === "value") {
      imports.push(node.source.value);
    }
  }
  dynamicImports(program, dynamic);
  return {
    imports,
    dynamic,
    client: program.directives.some(({ value }) => value.value === "use client"),
    server: program.directives.some(({ value }) => value.value === "use server"),
  };
}

const files = new Map<string, ReturnType<typeof readImports>>();

function resolved(name: string, file: string): string | undefined {
  if (name.startsWith("@/")) return fileOf(join(SOURCE, name.slice(2)));
  if (name.startsWith(".")) return fileOf(join(dirname(file), name));
  const [, pkg, subpath = ""] = /^@crm\/([^/]+)(\/.*)?$/.exec(name) ?? [];
  const target = pkg && workspaceExports.get(pkg)?.[`.${subpath}`];
  return typeof target === "string" ? fileOf(resolve(`packages/${pkg}`, target)) : undefined;
}

/**
 * The files an entry reaches, by who brings them: all of them, and those that run in the browser.
 * The bundler sends every client file an entry reaches, also those the page does not draw.
 */
export function reachedCode(entry: string, { followDynamic = false, stopAtClient = false } = {}) {
  const all = new Map<string, string | null>();
  const browser = new Map<string, string | null>();
  /** Modules of the server runtime that browser code names; the bundler ships stand-ins. */
  const nodeModules: string[] = [];
  const seen = new Set<string>();
  const visit = (file: string, parent: string | null, client: boolean) => {
    const source = files.get(file) ?? readImports(file);
    files.set(file, source);
    const inBrowser = client || source.client;
    const key = `${inBrowser} ${file}`;
    if (seen.has(key) || (source.server && (!followDynamic || client))) return;
    seen.add(key);
    if (!all.has(file)) all.set(file, parent);
    if (inBrowser && !browser.has(file)) browser.set(file, parent);
    if (stopAtClient && inBrowser) return;
    for (const name of followDynamic ? [...source.imports, ...source.dynamic] : source.imports) {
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
