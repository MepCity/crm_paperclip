import { addDays } from "@crm/core/format";
import type { RecordData } from "@crm/core/records";
import {
  dayDifference,
  dependenciesOf,
  isDone,
  milestoneOfTask,
  TASK_ORDER,
  taskDays,
} from "@crm/core/records/projects";

/** A task as the plan draws it. */
export interface PlanTask {
  id: string;
  record: RecordData;
  subject: string;
  days: { start: string; end: string } | null;
  milestone: string | null;
  after: readonly string[];
  done: boolean;
  order: number;
}
export interface PlanGroup {
  /** Null: the tasks without a milestone. */
  milestone: RecordData | null;
  tasks: readonly PlanTask[];
}
export type Edge = "start" | "end" | "both";

const text = (value: unknown) => (typeof value === "string" ? value : "");
/** Record ids grow, so records without an order of their own stand as they were made. */
const byAge = (a: string, b: string) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);

export function planTasks(records: readonly RecordData[]): PlanTask[] {
  return records
    .map((record) => ({
      id: record.id,
      record,
      subject: text(record.fields.Subject) || record.id,
      days: taskDays(record.fields),
      milestone: milestoneOfTask(record.fields),
      after: dependenciesOf(record.fields),
      done: isDone(record.fields),
      order: Number(record.fields[TASK_ORDER] ?? Number.MAX_SAFE_INTEGER),
    }))
    .sort((a, b) => a.order - b.order || byAge(a.id, b.id));
}

/** Milestones by their day, those without one last. */
export const sortedMilestones = (records: readonly RecordData[]): RecordData[] =>
  [...records].sort(
    (a, b) =>
      (text(a.fields.Due_Date) || "9999").localeCompare(text(b.fields.Due_Date) || "9999") ||
      Number(a.fields.Sequence ?? 0) - Number(b.fields.Sequence ?? 0) ||
      byAge(a.id, b.id),
  );

/** The tasks under their milestones; what has none, or one that is gone, comes last. */
export function planGroups(
  tasks: readonly PlanTask[],
  milestones: readonly RecordData[],
): PlanGroup[] {
  const known = new Set(milestones.map(({ id }) => id));
  const groups: PlanGroup[] = milestones.map((milestone) => ({
    milestone,
    tasks: tasks.filter((task) => task.milestone === milestone.id),
  }));
  const rest = tasks.filter((task) => !task.milestone || !known.has(task.milestone));
  return rest.length || !groups.length ? [...groups, { milestone: null, tasks: rest }] : groups;
}

/** The days of a task whose bar, or one end of it, is moved; it never gets shorter than a day. */
export function movedDays(
  { start, end }: { start: string; end: string },
  edge: Edge,
  steps: number,
): { start: string; end: string } {
  if (edge === "both") return { start: addDays(start, steps), end: addDays(end, steps) };
  if (edge === "start") {
    const next = addDays(start, steps);
    return { start: next > end ? end : next, end };
  }
  const next = addDays(end, steps);
  return { start, end: next < start ? start : next };
}

/** How many of the other tasks lie on other days than before. */
export function movedAlong(
  before: readonly PlanTask[],
  after: readonly PlanTask[],
  except: string,
): number {
  const old = new Map(before.map((task) => [task.id, task.days]));
  return after.filter(
    ({ id, days }) =>
      id !== except &&
      old.has(id) &&
      (old.get(id)?.start !== days?.start || old.get(id)?.end !== days?.end),
  ).length;
}

export const lengthOf = ({ start, end }: { start: string; end: string }) =>
  dayDifference(start, end) + 1;
