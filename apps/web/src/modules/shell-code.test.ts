import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { expect, test } from "vitest";

const SOURCE = resolve("apps/web/src");
const CORE = resolve("packages/core/src");
const isFile = (path: string) => existsSync(path) && statSync(path).isFile();
const fileOf = (path: string) =>
  [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`, `${path}/index.tsx`].find(isFile);
const coreExports = JSON.parse(readFileSync(resolve("packages/core/package.json"), "utf8"))
  .exports as Record<string, unknown>;

/** Files that `file` brings along; what it loads later with `import()` and types are left out. */
function broughtBy(file: string): string[] {
  const source = readFileSync(file, "utf8");
  const names = [
    ...source.matchAll(/^(?:import|export)\s+(?!type\b)[^;"]*?from\s+"([^"]+)"/gm),
    ...source.matchAll(/^import\s+"([^"]+)"/gm),
  ].map(([, name]) => name as string);
  return names.flatMap((name) => {
    if (name.startsWith("@/")) return fileOf(join(SOURCE, name.slice(2))) ?? [];
    if (name.startsWith(".")) return fileOf(join(dirname(file), name)) ?? [];
    if (!name.startsWith("@crm/core")) return [];
    const target = coreExports[name.replace("@crm/core", ".")];
    return typeof target === "string" ? (fileOf(resolve("packages/core", target)) ?? []) : [];
  });
}

/** Client files that the layout of the organization puts on each of its pages, by who brings them. */
function shellFiles(): Map<string, string | null> {
  const layout = join(SOURCE, "app/crm/[orgSlug]/layout.tsx");
  const from = new Map<string, string | null>();
  const seen = new Set<string>();
  const visit = (file: string, parent: string | null, client: boolean) => {
    const source = readFileSync(file, "utf8");
    const inBrowser = client || /^"use client"/m.test(source.slice(0, 400));
    const key = `${inBrowser} ${file}`;
    if (seen.has(key) || /^"use server"/.test(source)) return;
    seen.add(key);
    if (inBrowser && !from.has(file)) from.set(file, parent);
    for (const next of broughtBy(file)) visit(next, file, inBrowser);
  };
  visit(layout, null, false);
  return from;
}

test("the pages do not all load the code of lists, forms and record pages", () => {
  const files = shellFiles();
  expect(files.has(join(SOURCE, "components/shell/app-shell.tsx"))).toBe(true);
  const heavy = [
    join(SOURCE, "modules/registry.ts"),
    join(SOURCE, "components/records/form/select-record-dialog.tsx"),
    join(SOURCE, "components/records/detail/record-detail-screen.tsx"),
    join(SOURCE, "modules/chat/chat-panel.tsx"),
    join(SOURCE, "modules/ui-builder/component-host.tsx"),
    // Every text of a language: the browser gets those of the shown one (`#catalog-source`).
    join(SOURCE, "i18n/english.ts"),
    join(SOURCE, "i18n/turkish.ts"),
    // The countries with their states: 240 KB that only the server needs.
    join(CORE, "records/fixture/contacts/address-picklists.ts"),
  ];
  const found = heavy.flatMap((file) => {
    if (!files.has(file)) return [];
    const way: string[] = [];
    for (let at: string | null | undefined = file; at; at = files.get(at))
      way.push(relative(SOURCE, at));
    return [way.join(" <- ")];
  });
  expect(found).toEqual([]);
});
