import { errorText, type FieldErrorInput, ValidationError } from "../../../errors";

import { addDays } from "../../../format";
import { memberIdsOf } from "../../booking";
import type { FieldValue, RecordData } from "../../contract";
import {
  closesCycle,
  dayDifference,
  dependenciesOf,
  earliestStart,
  linkedId,
  MAX_DEPENDENCIES,
  MAX_LOG_MINUTES,
  MAX_TEMPLATE_DAY,
  MAX_TEMPLATE_MILESTONES,
  MAX_TEMPLATE_TASKS,
  MILESTONES,
  milestoneOfTask,
  PROJECT_TASK_FIELDS,
  PROJECT_TEMPLATES,
  PROJECTS,
  projectOfTask,
  TASK_DEPENDS,
  TASK_MILESTONE,
  TASK_ORDER,
  TASK_START,
} from "../../projects";
import type { FixtureHookContext, FixtureModuleHooks } from "../hooks";
import { indexedRows, VersionedMap } from "../versioned-map";

export type Rows = ReadonlyMap<string, RecordData>;

type ParentOf = (fields: RecordData["fields"]) => string | null;
/** Rows by their parent. A unit of many writes keeps an index; a plain map may still change. */
function rowsUnder(rows: Rows, name: string, parentOf: ParentOf, parent: string): RecordData[] {
  if (!(rows instanceof VersionedMap))
    return [...rows.values()].filter(({ fields }) => parentOf(fields) === parent);
  const keysOf = ({ fields }: RecordData) => {
    const id = parentOf(fields);
    return id ? [id] : [];
  };
  return indexedRows(rows, name, keysOf, parent);
}
export const projectTasks = (rows: Rows, project: string): RecordData[] =>
  rowsUnder(rows, "project", projectOfTask, project);
export const projectRows = (rows: Rows, project: string): RecordData[] =>
  rowsUnder(rows, "project", (fields) => linkedId(fields.Project, PROJECTS), project);
export const taskLogs = (rows: Rows, task: string): RecordData[] =>
  rowsUnder(rows, "task", (fields) => linkedId(fields.Task, "Tasks"), task);

function rowsOf(ctx: FixtureHookContext, module: string): Rows {
  if (!ctx.rows) throw new Error("This write has no records to read.");
  return ctx.rows(module);
}
const refuse = (field: string, key: string, text: string, values?: Record<string, string>) => {
  const message = errorText(key, text, values);
  return new ValidationError({ [field]: [message] }, message);
};

export const projectsHooks: FixtureModuleHooks = {
  applyRules(fields, input) {
    const errors: FieldErrorInput = {};
    const { Start_Date: start, End_Date: end } = fields;
    if (
      ("Start_Date" in input || "End_Date" in input) &&
      typeof start === "string" &&
      typeof end === "string" &&
      end < start
    )
      errors.End_Date = [
        errorText("campaignEndBeforeStart", "The end date cannot be before the start date."),
      ];
    for (const name of ["Budget", "Budgeted_Hours"])
      if (name in input && typeof fields[name] === "number" && fields[name] < 0)
        errors[name] = [errorText("projectNegative", "Enter zero or more.")];
    if (Object.keys(errors).length) throw new ValidationError(errors);
    if ("Members" in input) fields.Members = [...new Set(memberIdsOf(fields.Members))];
  },
};

/** What belongs to a project in a task: its place there, its days and what it waits for. */
export const applyProjectTaskRules: NonNullable<FixtureModuleHooks["applyRules"]> = (
  fields,
  input,
  previous,
  ctx,
) => {
  const project = projectOfTask(fields);
  if (!project) {
    for (const name of PROJECT_TASK_FIELDS)
      if (fields[name] !== undefined && fields[name] !== null) fields[name] = null;
    return;
  }
  const moved = !previous || projectOfTask(previous) !== project;
  const milestone = milestoneOfTask(fields);
  if (milestone && (moved || TASK_MILESTONE in input)) {
    const row = rowsOf(ctx, MILESTONES).get(milestone);
    if (linkedId(row?.fields.Project, PROJECTS) !== project) {
      if (input[TASK_MILESTONE])
        throw refuse(TASK_MILESTONE, "projectMilestone", "Choose a milestone of this project.");
      fields[TASK_MILESTONE] = null;
    }
  }

  const tasks = rowsOf(ctx, "Tasks");
  const inProject = (id: string) => {
    const found = tasks.get(id)?.fields;
    return found && projectOfTask(found) === project ? found : undefined;
  };
  const id = String(fields.id);
  if (input[TASK_DEPENDS] !== undefined && input[TASK_DEPENDS] !== null) {
    const wanted = [...new Set(dependenciesOf(fields))];
    if (
      !Array.isArray(input[TASK_DEPENDS]) ||
      wanted.length !== new Set(input[TASK_DEPENDS]).size ||
      wanted.length > MAX_DEPENDENCIES ||
      wanted.some((other) => !inProject(other))
    )
      throw refuse(TASK_DEPENDS, "projectDependency", "Choose tasks of this project.");
    if (closesCycle(id, wanted, (other) => dependenciesOf(inProject(other) ?? {})))
      throw refuse(
        TASK_DEPENDS,
        "projectCycle",
        "This dependency would make the tasks wait for each other.",
      );
    fields[TASK_DEPENDS] = wanted.length ? wanted : null;
  } else if (moved) fields[TASK_DEPENDS] = null;

  if (typeof fields[TASK_ORDER] !== "number")
    fields[TASK_ORDER] =
      projectTasks(tasks, project).reduce(
        (last, row) => Math.max(last, Number(row.fields[TASK_ORDER] ?? 0)),
        0,
      ) + 1;

  settleDays(fields, input, previous, inProject);
};

function settleDays(
  fields: Record<string, FieldValue>,
  input: Readonly<Record<string, FieldValue>>,
  previous: Readonly<Record<string, FieldValue>> | undefined,
  taskOf: (id: string) => Readonly<Record<string, FieldValue>> | undefined,
) {
  const sent = (name: string) => name in input && input[name] !== previous?.[name];
  if (!sent(TASK_START) && !sent("Due_Date") && !sent(TASK_DEPENDS)) return;
  const oldStart = previous?.[TASK_START];
  const oldEnd = previous?.Due_Date;
  let start = fields[TASK_START];
  const end = fields.Due_Date;
  if (typeof start === "string" && typeof end === "string" && end < start) {
    // Moved by its last day alone, as in the calendar: the task keeps its length.
    if (!sent("Due_Date") || sent(TASK_START) || typeof oldStart !== "string" || !oldEnd)
      throw refuse(
        sent("Due_Date") ? "Due_Date" : TASK_START,
        "taskDueBeforeStart",
        "The due date cannot be before the start date.",
      );
    const length = dayDifference(oldStart, String(oldEnd));
    start = addDays(end, -length);
    fields[TASK_START] = start;
  }
  const first = start ?? end;
  if (typeof first !== "string" || fields.Status === "Completed") return;
  const earliest = earliestStart(dependenciesOf(fields), taskOf);
  if (!earliest || first >= earliest.day) return;
  // A new dependency moves the task behind the one it waits for; a day typed too early is refused.
  if (!sent(TASK_START) && !sent("Due_Date")) {
    const length = typeof end === "string" ? dayDifference(first, end) : 0;
    fields[TASK_START] = earliest.day;
    if (typeof end === "string") fields.Due_Date = addDays(earliest.day, length);
    return;
  }
  throw refuse(
    sent(TASK_START) ? TASK_START : "Due_Date",
    "taskTooEarly",
    `This task waits for "${String(taskOf(earliest.task)?.Subject ?? "")}" and can start on ${earliest.day} at the earliest.`,
    { task: String(taskOf(earliest.task)?.Subject ?? ""), date: earliest.day },
  );
}

export const milestonesHooks: FixtureModuleHooks = {
  applyRules(fields, _input, previous) {
    if (previous && linkedId(previous.Project, PROJECTS) !== linkedId(fields.Project, PROJECTS))
      throw refuse("Project", "projectFixed", "A milestone stays in its project.");
  },
};

export const timeLogsHooks: FixtureModuleHooks = {
  applyRules(fields, _input, _previous, ctx) {
    const task = linkedId(fields.Task, "Tasks");
    const project = task && projectOfTask(rowsOf(ctx, "Tasks").get(task)?.fields ?? {});
    if (!project) throw refuse("Task", "timeLogTask", "Choose a task that belongs to a project.");
    fields.Project = { module: PROJECTS, id: project };
    const { Minutes: minutes } = fields;
    if (!(typeof minutes === "number" && minutes >= 1 && minutes <= MAX_LOG_MINUTES))
      throw refuse("Minutes", "timeLogMinutes", "Enter more than zero and at most 24 hours.");
    fields.Billable = fields.Billable === true;
  },
};

const isText = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max;
const isDay = (value: unknown) =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_TEMPLATE_DAY;
const object = (value: unknown) =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** Whether the rows can be made into a project as they are; written by hand they may not. */
function planFits(milestones: readonly unknown[], tasks: readonly unknown[]): boolean {
  if (milestones.length > MAX_TEMPLATE_MILESTONES || tasks.length > MAX_TEMPLATE_TASKS)
    return false;
  const milestoneKeys = new Set(milestones.map((row) => object(row).key));
  const after = new Map(tasks.map((row) => [object(row).key, object(row).after]));
  if (milestoneKeys.size !== milestones.length || after.size !== tasks.length) return false;
  const fits =
    milestones
      .map(object)
      .every(
        ({ key, name, due }) =>
          isText(key, 64) && isText(name, 120) && (due === null || isDay(due)),
      ) &&
    tasks
      .map(object)
      .every(
        (task) =>
          isText(task.key, 64) &&
          isText(task.subject, 255) &&
          (task.milestone === null || milestoneKeys.has(task.milestone)) &&
          (task.start === null || isDay(task.start)) &&
          isDay(task.days) &&
          (task.days as number) >= 1 &&
          (task.priority === null || isText(task.priority, 120)) &&
          (task.description === null ||
            (typeof task.description === "string" && task.description.length <= 32_000)) &&
          Array.isArray(task.after) &&
          task.after.length <= MAX_DEPENDENCIES &&
          task.after.every((key) => after.has(key)),
      );
  const afterOf = (key: string) => (after.get(key) ?? []) as readonly string[];
  return (
    fits &&
    [...after.keys()].every((key) => !closesCycle(String(key), afterOf(String(key)), afterOf))
  );
}

export const templatesHooks: FixtureModuleHooks = {
  applyRules(fields, _input, previous, ctx) {
    const name = String(fields.Template_Name).trim();
    fields.Template_Name = name;
    for (const row of rowsOf(ctx, PROJECT_TEMPLATES).values())
      if (
        row.id !== previous?.id &&
        String(row.fields.Template_Name).toLowerCase() === name.toLowerCase()
      )
        throw refuse(
          "Template_Name",
          "projectTemplateName",
          "A template with this name already exists.",
        );
    const { Milestones: milestones, Tasks: tasks } = fields;
    fields.Milestones = Array.isArray(milestones) ? milestones : [];
    fields.Tasks = Array.isArray(tasks) ? tasks : [];
    if (!planFits(fields.Milestones as readonly unknown[], fields.Tasks as readonly unknown[]))
      throw refuse("Tasks", "projectTemplatePlan", "The rows of this template are not complete.");
  },
};
