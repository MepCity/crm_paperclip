import { expect, test } from "vitest";
import { reachedCode, waysTo } from "./reached-code";

/** Client files that the layout of the organization puts on each of its pages. */
const shell = reachedCode("app/crm/[orgSlug]/layout.tsx");

test("the pages do not all load the code of lists, forms and record pages", () => {
  expect(waysTo(shell.browser, (path) => path === "components/shell/app-shell.tsx")).toHaveLength(
    1,
  );
  const heavy = [
    "modules/registry.ts",
    "components/records/form/select-record-dialog.tsx",
    "components/records/detail/record-detail-screen.tsx",
    "modules/chat/chat-panel.tsx",
    "modules/ui-builder/component-host.tsx",
    // Every text of a language: the browser gets those of the shown one (`#catalog-source`).
    "i18n/english.ts",
    "i18n/turkish.ts",
    // The countries with their states: 240 KB that only the server needs.
    "../../../packages/core/src/records/fixture/contacts/address-picklists.ts",
  ];
  expect(waysTo(shell.browser, (path) => heavy.includes(path))).toEqual([]);
});

test("the pages do not all load stand-ins for modules of the server", () => {
  expect(shell.nodeModules).toEqual([]);
});
