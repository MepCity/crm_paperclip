import { expect, test } from "vitest";
import { TASKS_PRESENTATIONS, TASKS_SORT_FIELD_LABELS, tasksListPageConfig } from "./list-config";

test("defines Tasks identity labels and routes using the Subject link column", () => {
  expect(tasksListPageConfig.module).toBe("Tasks");
  expect(tasksListPageConfig.linkField).toBe("Subject");
  expect(tasksListPageConfig.createLabel).toBe("Create Task");
  expect(tasksListPageConfig.filterTitle).toBe("Filter Tasks by");
  expect(tasksListPageConfig.pinnedViews).toEqual(["All Tasks"]);
  expect(tasksListPageConfig.paths.create("sample-org", "Tasks")).toContain("/tab/Tasks/create");
  expect(TASKS_SORT_FIELD_LABELS).toContain("Due Date");
  expect(TASKS_SORT_FIELD_LABELS).toContain("Task Owner");
});

test("draws five view type tiles without Sheet", () => {
  expect(TASKS_PRESENTATIONS).toEqual(["table", "board", "chart", "timeline", "split"]);
});
