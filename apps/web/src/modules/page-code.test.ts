import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { reachedCode, SOURCE, waysTo } from "./reached-code";

const code = (page: string) => reachedCode(`app/crm/[orgSlug]/tab/[moduleTab]/${page}`);
const definition = /^modules\/(?!inventory\/)[^/]+\/definition\.tsx?$/;
const forms = ["create/page.tsx", "[recordId]/edit/page.tsx", "[recordId]/clone/page.tsx"];
const lists = ["list/page.tsx", "custom-view/[viewId]/list/page.tsx", "begin/page.tsx"];
const prefetchGraph = { followDynamic: true, stopAtClient: true };
const screenDefinition = (path: string) =>
  path === "modules/registry.ts" || /^modules\/.*\/definition\.tsx?$/.test(path);

test("the definitions this test looks for are where it looks", () => {
  const found = readdirSync(join(SOURCE, "modules"), { recursive: true, encoding: "utf8" });
  expect(found.filter((path) => definition.test(`modules/${path}`)).length).toBeGreaterThan(20);
  expect(code("list/page.tsx").all.size).toBeGreaterThan(100);
});

test.each([...lists, "[recordId]/page.tsx", ...forms])(
  "%s brings the screens of no module",
  (page) => {
    expect(
      waysTo(code(page).all, (path) => path === "modules/registry.ts" || definition.test(path)),
    ).toEqual([]);
  },
);

test.each(lists)("%s brings neither record pages nor whole forms", (page) => {
  expect(
    waysTo(code(page).all, (path) =>
      [
        "components/records/detail/record-detail-screen.tsx",
        "components/records/form/record-form-screen.tsx",
        "components/records/merge/merge-duplicates-screen.tsx",
      ].includes(path),
    ),
  ).toEqual([]);
});

test("the code of lists brings no record page and no form, and that of forms no list", () => {
  const late = (kind: string, unwanted: string[]) =>
    waysTo(reachedCode(`modules/pages/${kind}.tsx`).all, (path) => unwanted.includes(path));
  const record = "components/records/detail/record-detail-screen.tsx";
  const list = "components/records/list/module-list-screen.tsx";
  const wholeForm = "components/records/form/record-form-screen.tsx";
  expect(late("list", [record, wholeForm, "modules/registry.ts"])).toEqual([]);
  expect(late("form", [record, list, "modules/registry.ts"])).toEqual([]);
  expect(late("list", [list])).toHaveLength(1);
  expect(late("form", [wholeForm])).toHaveLength(1);
});

test("a record page brings no list page and no form page", () => {
  expect(
    waysTo(code("[recordId]/page.tsx").all, (path) =>
      [
        "components/records/list/module-list-screen.tsx",
        "components/records/form/record-form-screen.tsx",
      ].includes(path),
    ),
  ).toEqual([]);
});

test("loading the automation library keeps mail delivery behind its workflow action", () => {
  const graph = reachedCode("lib/automation.ts");
  expect(
    waysTo(graph.all, (path) =>
      /^server\/mail\/(workflow|provider|organization-addresses|write)\.ts$/.test(path),
    ),
  ).toEqual([]);
  expect(waysTo(graph.browser, (path) => path.includes("/mail/"))).toEqual([]);
});

test("module pages keep the authenticated prefetch transport on the server", () => {
  for (const page of [
    "list/page.tsx",
    "custom-view/[viewId]/list/page.tsx",
    "[recordId]/page.tsx",
  ]) {
    const reached = code(page);
    const transport = (path: string) => path === "lib/api/page-record-service.ts";
    expect(waysTo(reached.all, transport)).toHaveLength(1);
    expect(waysTo(reached.browser, transport)).toEqual([]);
  }
});

test.each(["list", "record"])("%s prefetch only reaches server and shared code", (kind) => {
  const graph = reachedCode(`modules/routes/${kind}-prefetch.ts`, prefetchGraph);
  expect(waysTo(graph.all, screenDefinition)).toEqual([]);
  expect(waysTo(graph.all, (path) => graph.browser.has(join(SOURCE, path)))).toEqual([]);
});

test("the shared module route only reaches its own client boundaries", () => {
  const graph = reachedCode("modules/module-route.tsx", prefetchGraph);
  expect(waysTo(graph.all, screenDefinition)).toEqual([]);
  expect(waysTo(graph.browser, () => true).sort()).toEqual([
    "components/shell/not-found-message.tsx <- modules/module-route.tsx",
    "components/shell/page-title.tsx <- modules/module-route.tsx",
    "modules/module-route-client.tsx <- modules/module-route.tsx",
  ]);
});

test.each([...lists, "[recordId]/page.tsx", ...forms])(
  "%s brings no stand-in for the server",
  (page) => {
    expect(code(page).nodeModules).toEqual([]);
  },
);

test("the layout of the organization brings the common styles, and no page needs others", () => {
  const styles = (entry: string) =>
    waysTo(reachedCode(entry).all, (path) => path.endsWith(".css")).map((way) => way.split(" ")[0]);
  expect(styles("app/crm/[orgSlug]/layout.tsx")).toEqual(["components/parts.css"]);
  const files = readdirSync(join(SOURCE, "modules"), { recursive: true, encoding: "utf8" });
  // Code that comes with `import()` is not followed, so each of its files is named here.
  const fetched = files.filter((path) =>
    /^(pages|routes)\/[^.]+\.tsx$|^[^/]+\/record-page\.tsx$/.test(path),
  );
  expect(fetched.length).toBeGreaterThan(15);
  for (const late of [...fetched, "module-record-detail.tsx", "made/screens.tsx", "registry.ts"])
    expect([
      late,
      ...styles(`modules/${late}`).filter((path) => path !== "components/parts.css"),
    ]).toEqual([late]);
});

test("styles that are in the common file are not imported a second time", () => {
  const parts = join(SOURCE, "components/parts.css");
  const common = [...readFileSync(parts, "utf8").matchAll(/^@import "([^"]+)";/gm)].map(
    ([, name = ""]) => join(SOURCE, "components", name),
  );
  expect(common.length).toBeGreaterThan(30);
  const again = readdirSync(SOURCE, { recursive: true, encoding: "utf8" })
    .filter((path) => /\.tsx?$/.test(path))
    .flatMap((path) =>
      [...readFileSync(join(SOURCE, path), "utf8").matchAll(/^import "([^"]+\.css)";/gm)]
        .map(([, name = ""]) =>
          name.startsWith("@/") ? join(SOURCE, name.slice(2)) : join(SOURCE, path, "..", name),
        )
        .filter((file) => common.includes(file))
        .map((file) => `${path} -> ${file}`),
    );
  expect(again).toEqual([]);
});

test("every file of styles is in the common file or imported by the code that needs it", () => {
  const files = readdirSync(SOURCE, { recursive: true, encoding: "utf8" });
  const imported = new Set(
    files
      .filter((path) => /\.(tsx?|css)$/.test(path) && !/\.test\.tsx?$/.test(path))
      .flatMap((path) =>
        [
          ...readFileSync(join(SOURCE, path), "utf8").matchAll(
            /^(?:@import|import) "([^"]+\.css)";/gm,
          ),
        ].map(([, name = ""]) =>
          name.startsWith("@/") ? join(SOURCE, name.slice(2)) : join(SOURCE, path, "..", name),
        ),
      ),
  );
  expect(imported.size).toBeGreaterThan(40);
  expect(
    files.filter((path) => path.endsWith(".css") && !imported.has(join(SOURCE, path))),
  ).toEqual([]);
});
