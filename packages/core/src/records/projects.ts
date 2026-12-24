import { addDays } from "../format";
import type { FieldValue, RecordData } from "./contract";

/** Projects (ADR 0044): what the server and the project page have in common. */
export const PROJECTS = "Projects";
export const MILESTONES = "Project_Milestones";
export const TIME_LOGS = "Project_Time_Logs";
export const PROJECT_TEMPLATES = "Project_Templates";
/** Rows of a project and templates: records without a page, whose rights are those of Projects. */
export const PROJECT_CHILD_MODULES: readonly string[] = [MILESTONES, TIME_LOGS, PROJECT_TEMPLATES];

export const PROJECT_STATUSES = ["Planned", "Active", "On Hold", "Completed", "Cancelled"] as const;
/** Fields that a task has only while it belongs to a project. */
export const TASK_START = "Start_Date__s";
export const TASK_MILESTONE = "Milestone__s";
export const TASK_DEPENDS = "Depends_On__s";
export const TASK_ORDER = "Sequence__s";
export const PROJECT_TASK_FIELDS = [TASK_START, TASK_MILESTONE, TASK_DEPENDS, TASK_ORDER] as const;

export const MAX_DEPENDENCIES = 50;
export const MAX_LOG_MINUTES = 24 * 60;

type Fields = Readonly<Record<string, FieldValue>>;

export function linkedId(value: FieldValue | undefined, module: string): string | null {
  return value !== null &&
    typeof value === "object" &&
    "id" in value &&
    "module" in value &&
    value.module === module &&
    typeof value.id === "string"
    ? value.id
    : null;
}
/** The project a task belongs to: the record it is related to. */
export const projectOfTask = (fields: Fields): string | null => linkedId(fields.What_Id, PROJECTS);
export const milestoneOfTask = (fields: Fields): string | null =>
  linkedId(fields[TASK_MILESTONE], MILESTONES);
export const dependenciesOf = (fields: Fields): readonly string[] => {
  const value = fields[TASK_DEPENDS];
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
};

/** Whole days from one calendar day to another. */
export const dayDifference = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const day = (value: FieldValue | undefined): string | null =>
  typeof value === "string" && value ? value.slice(0, 10) : null;

/** The days a task takes; a task with one date takes that day. */
export function taskDays(fields: Fields): { start: string; end: string } | null {
  const start = day(fields[TASK_START]);
  const end = day(fields.Due_Date);
  if (!start && !end) return null;
  const from = (start ?? end) as string;
  const to = (end ?? start) as string;
  return { start: from, end: to < from ? from : to };
}
export const isDone = (fields: Fields): boolean => fields.Status === "Completed";

/** Whether `id` would wait for itself once it depends on `wanted`. */
export function closesCycle(
  id: string,
  wanted: readonly string[],
  dependencies: (id: string) => readonly string[],
): boolean {
  const seen = new Set<string>();
  const open = [...wanted];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    if (next === id) return true;
    if (seen.has(next)) continue;
    seen.add(next);
    open.push(...dependencies(next));
  }
  return false;
}

/**
 * The first day a task can start: the day after the last of the tasks it waits for ends. A task
 * that is done, has no date or is not in the project holds nothing back.
 */
export function earliestStart(
  dependencies: readonly string[],
  taskOf: (id: string) => Fields | undefined,
): { day: string; task: string } | null {
  let found: { day: string; task: string } | null = null;
  for (const id of dependencies) {
    const fields = taskOf(id);
    if (!fields || isDone(fields)) continue;
    const days = taskDays(fields);
    if (!days) continue;
    const next = addDays(days.end, 1);
    if (!found || next > found.day) found = { day: next, task: id };
  }
  return found;
}

/**
 * Moves what waits for the `changed` tasks to later days, as far as it has to, keeping the length
 * of each task. Finished and locked tasks stay where they are, and nothing ever moves to an earlier day.
 */
export function pushedTasks(
  tasks: ReadonlyMap<string, Fields>,
  changed: Iterable<string>,
): Map<string, { start: string; end: string }> {
  const waiting = new Map<string, string[]>();
  for (const [id, fields] of tasks)
    for (const before of dependenciesOf(fields))
      if (tasks.has(before)) waiting.set(before, [...(waiting.get(before) ?? []), id]);
  const moved = new Map<string, { start: string; end: string }>();
  const at = (id: string): Fields | undefined => {
    const fields = tasks.get(id);
    const days = moved.get(id);
    return fields && days ? { ...fields, [TASK_START]: days.start, Due_Date: days.end } : fields;
  };
  const queue = [...changed];
  // Cycles are refused when they are entered; this only keeps bad old data from running forever.
  let steps = tasks.size * tasks.size + queue.length + 1;
  for (let id = queue.shift(); id !== undefined && steps-- > 0; id = queue.shift())
    for (const next of waiting.get(id) ?? []) {
      const fields = at(next);
      const days = fields && taskDays(fields);
      if (!fields || !days || isDone(fields) || fields.Locked__s === true) continue;
      const earliest = earliestStart(dependenciesOf(fields), at);
      if (!earliest || days.start >= earliest.day) continue;
      const length = dayDifference(days.start, days.end);
      moved.set(next, { start: earliest.day, end: addDays(earliest.day, length) });
      queue.push(next);
    }
  return moved;
}

/** Share of the tasks that are done, in whole percent; a project without tasks is at zero. */
export function progressOf(tasks: Iterable<RecordData>): number {
  let all = 0;
  let done = 0;
  for (const { fields } of tasks) {
    all += 1;
    if (isDone(fields)) done += 1;
  }
  return all ? Math.floor((done / all) * 100) : 0;
}
export const hoursOf = (minutes: number): number => Math.round((minutes / 60) * 100) / 100;

/** A template's days count from the first day of the project, which is day 0. */
export interface TemplateMilestone {
  key: string;
  name: string;
  due: number | null;
}
export interface TemplateTask {
  key: string;
  subject: string;
  milestone: string | null;
  start: number | null;
  /** How many days it takes; at least one. */
  days: number;
  priority: string | null;
  description: string | null;
  after: readonly string[];
}
export interface TemplatePlan {
  milestones: readonly TemplateMilestone[];
  tasks: readonly TemplateTask[];
}
export const MAX_TEMPLATE_TASKS = 200;
export const MAX_TEMPLATE_MILESTONES = 50;
export const MAX_TEMPLATE_DAY = 3650;
