import { expect, test } from "vitest";
import { CALLS_PRESENTATIONS, CALLS_SORT_FIELD_LABELS, callsListPageConfig } from "./list-config";

test("defines Calls identity labels and routes using the Subject link column", () => {
  expect(callsListPageConfig.module).toBe("Calls");
  expect(callsListPageConfig.linkField).toBe("Subject");
  expect(callsListPageConfig.linkFieldLabel).toBe("Subject");
  expect(callsListPageConfig.createLabel).toBe("Create Call");
  expect(callsListPageConfig.filterTitle).toBe("Filter Calls by");
  expect(callsListPageConfig.pinnedViews).toEqual(["All Calls"]);
  expect(callsListPageConfig.badgeColumn).toBe(false);
  expect(callsListPageConfig.phoneCall).toBeUndefined();
  expect(callsListPageConfig.paths.create("sample-org", "Calls")).toContain("/tab/Calls/create");
  expect(CALLS_SORT_FIELD_LABELS).toContain("Subject");
  expect(CALLS_SORT_FIELD_LABELS).toContain("Call Type");
  expect(CALLS_SORT_FIELD_LABELS).toContain("Call Start Time");
  expect(CALLS_SORT_FIELD_LABELS).toContain("Call Duration");
  expect(CALLS_SORT_FIELD_LABELS).toContain("Call Owner");
  expect(CALLS_SORT_FIELD_LABELS).toContain("Contact Name");
  expect(CALLS_SORT_FIELD_LABELS).not.toContain("Lead Status");
  expect(CALLS_SORT_FIELD_LABELS).not.toContain("Due Date");
  expect(CALLS_SORT_FIELD_LABELS).toHaveLength(26);
});

test("draws four view type tiles without Timeline or Sheet", () => {
  expect(CALLS_PRESENTATIONS).toEqual(["table", "board", "chart", "split"]);
});
