import type { RecordData } from "@crm/core/records";
import { expect, test } from "vitest";
import { movedAlong, movedDays, planGroups, planTasks, sortedMilestones } from "./plan-model";

const task = (id: string, fields: Record<string, unknown> = {}) =>
  ({ id, fields: { Subject: id, ...fields } }) as RecordData;
const at = (id: string) => ({ module: "Project_Milestones", id });

test("tasks stand in their order, the rest as they were made", () => {
  const rows = [
    task("10"),
    task("9"),
    task("3", { Sequence__s: 2 }),
    task("4", { Sequence__s: 1, Status: "Completed", Due_Date: "2027-01-05" }),
  ];
  const tasks = planTasks(rows);
  expect(tasks.map(({ id }) => id)).toEqual(["4", "3", "9", "10"]);
  expect(tasks[0]).toMatchObject({
    done: true,
    days: { start: "2027-01-05", end: "2027-01-05" },
    after: [],
  });
});

test("tasks stand under milestones by day; what lost its milestone is not lost", () => {
  const milestones = sortedMilestones([
    task("m3"),
    task("m2", { Due_Date: "2027-02-01" }),
    task("m1", { Due_Date: "2027-01-01" }),
  ]);
  expect(milestones.map(({ id }) => id)).toEqual(["m1", "m2", "m3"]);
  const tasks = planTasks([
    task("1", { Milestone__s: at("m2") }),
    task("2", { Milestone__s: at("gone") }),
    task("3"),
  ]);
  expect(
    planGroups(tasks, milestones).map((group) => [
      group.milestone?.id ?? null,
      group.tasks.map(({ id }) => id),
    ]),
  ).toEqual([
    ["m1", []],
    ["m2", ["1"]],
    ["m3", []],
    [null, ["2", "3"]],
  ]);
  expect(planGroups([], [])).toEqual([{ milestone: null, tasks: [] }]);
});

test("a bar moves as a whole or at one end and never gets shorter than a day", () => {
  const days = { start: "2027-01-04", end: "2027-01-06" };
  expect(movedDays(days, "both", 30)).toEqual({ start: "2027-02-03", end: "2027-02-05" });
  expect(movedDays(days, "start", 9)).toEqual({ start: "2027-01-06", end: "2027-01-06" });
  expect(movedDays(days, "end", -9)).toEqual({ start: "2027-01-04", end: "2027-01-04" });
});

test("counts the tasks that moved along", () => {
  const day = (Due_Date: string) => ({ Due_Date });
  const before = planTasks([task("1", day("2027-01-01")), task("2", day("2027-01-02")), task("3")]);
  const after = planTasks([task("1", day("2027-01-03")), task("2", day("2027-01-04")), task("3")]);
  expect(movedAlong(before, after, "1")).toBe(1);
});
