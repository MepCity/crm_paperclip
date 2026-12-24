import { expect, test } from "vitest";
import { casesListPageConfig } from "./list-config";

test("list config names the link column and labels for Cases", () => {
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
  expect(casesListPageConfig.paths.drafts).toBeDefined();
});
