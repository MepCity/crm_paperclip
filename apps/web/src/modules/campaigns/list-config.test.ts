import { expect, test } from "vitest";
import { campaignsListPageConfig } from "./list-config";

test("list config names the link column and labels", () => {
  expect(campaignsListPageConfig).toMatchObject({
    module: "Campaigns",
    linkField: "Campaign_Name",
    pluralLabel: "Campaigns",
    createLabel: "Create Campaign",
  });
  expect(campaignsListPageConfig.sortFieldLabels).toContain("Campaign Name");
  expect(campaignsListPageConfig.paths.tags).toBeDefined();
});
