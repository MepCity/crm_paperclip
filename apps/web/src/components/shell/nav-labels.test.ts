import { expect, test } from "vitest";
import { english, turkish } from "@/i18n/catalogs";
import { shellLabelKeys } from "@/i18n/shell-labels";
import { appNav, shellNav } from "./nav";

test("every row of the menu has a Turkish name", () => {
  const rows = [
    ...shellNav.links,
    ...Object.values(appNav).flatMap(({ links }) => links),
    ...shellNav.sections.flatMap((section) => [
      ...section.groups.flatMap((group) => [group, ...group.links]),
      ...(section.links ?? []),
    ]),
  ];
  expect(rows.length).toBeGreaterThan(25);
  const untranslated = rows.filter(({ id, label }) => {
    const key = shellLabelKeys[id];
    return !key || english.shell[key] !== label || !turkish.shell[key];
  });
  expect(untranslated.map(({ id }) => id)).toEqual([]);
});
