import { expect, test } from "vitest";
import { solutionsListPageConfig } from "./list-config";

test("list config names the link column and labels for Solutions", () => {
  expect(solutionsListPageConfig).toMatchObject({
    module: "Solutions",
    linkField: "Solution_Title",
    pluralLabel: "Solutions",
    createLabel: "Create Solution",
    filterTitle: "Filter Solutions by",
    pinnedViews: ["All Solutions"],
    badgeColumn: false,
  });
  expect(solutionsListPageConfig.sortFieldLabels).toContain("Solution Title");
  expect(solutionsListPageConfig.sortFieldLabels).toContain("Solution Number");
});
