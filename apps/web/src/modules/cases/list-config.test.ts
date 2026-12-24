import { expect, test } from "vitest";
import { casesListPageConfig } from "./list-config";

test("list config names the link column, labels and Actions rows for Cases", () => {
  expect(casesListPageConfig).toMatchObject({
    module: "Cases",
    linkField: "Subject",
    pluralLabel: "Cases",
    createLabel: "Create Case",
    filterTitle: "Filter Cases by",
    pinnedViews: ["All Cases"],
    badgeColumn: false,
  });
  expect(casesListPageConfig.sortFieldLabels).toContain("Subject");
  expect(casesListPageConfig.sortFieldLabels).toContain("Case Number");
  const rows = casesListPageConfig.inventory?.actions.map((a) => a.label);
  expect(rows).toEqual([
    "Mass Transfer",
    "Mass Delete",
    "Mass Update",
    "Manage Tags",
    "Drafts",
    "Mass Email",
    "Approve Cases",
    "Create Client Script",
    "Export Cases",
    "Sheet view",
    "Print View",
  ]);
  const manageTags = casesListPageConfig.inventory?.actions.find((a) => a.id === "tags");
  expect(manageTags?.laterModule).toBeUndefined();
  const exportItem = casesListPageConfig.inventory?.actions.find((a) => a.id === "export");
  expect(exportItem).toEqual({ id: "export", label: "Export Cases" });
  const massEmail = casesListPageConfig.inventory?.actions.find((a) => a.id === "mass-email");
  expect(massEmail).toEqual({ id: "mass-email", label: "Mass Email" });
  const approve = casesListPageConfig.inventory?.actions.find((a) => a.id === "approve");
  expect(approve?.laterModule).toBeUndefined();
  const sheet = casesListPageConfig.inventory?.actions.find((a) => a.id === "sheet");
  expect(sheet).toBeDefined();
  expect(sheet?.laterModule).toBeUndefined();
  const print = casesListPageConfig.inventory?.actions.find((a) => a.id === "print");
  expect(print?.submenu?.map((r) => r.label)).toEqual(["Print Default view", "Print Using Canvas"]);
  expect(casesListPageConfig.paths.drafts).toBeDefined();
});
