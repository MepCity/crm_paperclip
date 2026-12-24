import { expect, test } from "vitest";
import {
  LEADS_LIST_CURRENCY_CODE,
  LEADS_MODULE,
  LEADS_SORT_FIELD_LABELS,
  leadsListPageConfig,
} from "./list-config";

test("defines Leads identity labels, default view and routes using the Full_Name link column", () => {
  expect(leadsListPageConfig.module).toBe(LEADS_MODULE);
  expect(leadsListPageConfig.module).toBe("Leads");
  expect(leadsListPageConfig.linkField).toBe("Full_Name");
  expect(leadsListPageConfig.linkFieldLabel).toBe("Lead Name");
  expect(leadsListPageConfig.singularLabel).toBe("Lead");
  expect(leadsListPageConfig.pluralLabel).toBe("Leads");
  expect(leadsListPageConfig.createLabel).toBe("Create Lead");
  expect(leadsListPageConfig.filterTitle).toBe("Filter Leads by");
  expect(leadsListPageConfig.filterGroups.length).toBeGreaterThan(0);
  expect(leadsListPageConfig.defaultPresentation).toBeUndefined();
  expect(LEADS_LIST_CURRENCY_CODE).toBe("TRY");

  expect(leadsListPageConfig.paths.defaultList("sample-org", "Leads")).toContain("/tab/Leads/list");
  expect(leadsListPageConfig.paths.customList("sample-org", "Leads", "v1")).toContain(
    "/tab/Leads/custom-view/v1/list",
  );
  expect(leadsListPageConfig.paths.record("sample-org", "Leads", "rec-1")).toContain(
    "/tab/Leads/rec-1",
  );
  expect(leadsListPageConfig.paths.create("sample-org", "Leads")).toContain("/tab/Leads/create");

  expect(leadsListPageConfig.sortFieldLabels).toBe(LEADS_SORT_FIELD_LABELS);
  expect(LEADS_SORT_FIELD_LABELS).toContain("Lead Name");
  expect(LEADS_SORT_FIELD_LABELS).toContain("Lead Status");
  expect(LEADS_SORT_FIELD_LABELS).toContain("Lead Source");
  expect(LEADS_SORT_FIELD_LABELS).toContain("Company");
  expect(LEADS_SORT_FIELD_LABELS).toContain("Annual Revenue");
  expect(LEADS_SORT_FIELD_LABELS).not.toContain("Contact Name");
  expect(LEADS_SORT_FIELD_LABELS).not.toContain("Deal Name");
  expect(LEADS_SORT_FIELD_LABELS).not.toContain("Account Name");
  expect(LEADS_SORT_FIELD_LABELS).toHaveLength(39);
});
