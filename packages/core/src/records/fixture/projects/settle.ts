import { isLaterActivity, LAST_ACTIVITY_TIME } from "../../../activity-automation/record-activity";
import type { FieldValue, RecordData } from "../../contract";
import {
  hoursOf,
  linkedId,
  PROJECTS,
  progressOf,
  projectOfTask,
  pushedTasks,
  TASK_DEPENDS,
  TASK_START,
  TIME_LOGS,
} from "../../projects";
import { sameValue } from "../../same-value";
import type { FixtureModuleStore } from "../hooks";
import { changedKeys } from "../versioned-map";
import { projectRows, projectTasks, type Rows, taskLogs } from "./rules";

type Modules = ReadonlyMap<string, FixtureModuleStore>;
interface Settling {
  before: Modules;
  after: Modules;
  writable: (module: string) => Map<string, RecordData>;
}
const NONE: Rows = new Map();

function changes({ before, after }: Settling, module: string) {
  const prior = before.get(module)?.records ?? NONE;
  const current = after.get(module)?.records ?? NONE;
  if (prior === current) return [];
  return [...(changedKeys(prior, current) ?? new Set([...prior.keys(), ...current.keys()]))]
    .map((id) => ({ id, was: prior.get(id), now: current.get(id) }))
    .filter(({ was, now }) => was !== now);
}

/**
 * What the change of a task means for the others of its project: the ones that wait for it move to
 * later days. Runs before the history is written, so that each of them tells of it.
 */
export function settleSchedule(
  settling: Settling,
  stamp: { Modified_By: FieldValue; Modified_Time: string },
): { record: RecordData; previous: RecordData }[] {
  const plans = new Map<string, string[]>();
  const relocated: string[] = [];
  for (const { id, was, now } of changes(settling, "Tasks")) {
    if (!now) continue;
    const project = projectOfTask(now.fields);
    if (was && project !== projectOfTask(was.fields)) relocated.push(id);
    if (!project) continue;
    const differs = (name: string) =>
      !sameValue(was?.fields[name] ?? null, now.fields[name] ?? null);
    if (["Due_Date", TASK_START, "Status", TASK_DEPENDS].some(differs))
      plans.set(project, [...(plans.get(project) ?? []), id]);
  }
  // Time stays with its task, also when that goes to another project.
  for (const id of relocated) {
    const task = settling.after.get("Tasks")?.records.get(id);
    const project = task && projectOfTask(task.fields);
    for (const log of taskLogs(settling.after.get(TIME_LOGS)?.records ?? NONE, id))
      settling.writable(TIME_LOGS).set(log.id, {
        ...log,
        fields: { ...log.fields, Project: project ? { module: PROJECTS, id: project } : null },
      });
  }
  const moved: { record: RecordData; previous: RecordData }[] = [];
  for (const [project, changed] of plans) {
    const rows = settling.after.get("Tasks")?.records ?? NONE;
    const tasks = new Map(projectTasks(rows, project).map((task) => [task.id, task]));
    const fields = new Map([...tasks].map(([id, task]) => [id, task.fields]));
    for (const [id, days] of pushedTasks(fields, changed)) {
      const previous = tasks.get(id) as RecordData;
      const record = {
        ...previous,
        fields: {
          ...previous.fields,
          ...stamp,
          ...(isLaterActivity(stamp.Modified_Time, previous.fields[LAST_ACTIVITY_TIME])
            ? { [LAST_ACTIVITY_TIME]: stamp.Modified_Time }
            : {}),
          [TASK_START]: days.start,
          ...(previous.fields.Due_Date ? { Due_Date: days.end } : {}),
        },
      };
      settling.writable("Tasks").set(id, record);
      moved.push({ record, previous });
    }
  }
  return moved;
}

/** Progress and hours of every project that this commit touched. */
export function settleProjects(settling: Settling): void {
  const touched = new Set<string>();
  const add = (id: string | null) => {
    if (id) touched.add(id);
  };
  for (const { was, now } of changes(settling, "Tasks")) {
    const [from, to] = [was, now].map((row) => (row ? projectOfTask(row.fields) : null));
    if (from === to && was?.fields.Status === now?.fields.Status) continue;
    add(from ?? null);
    add(to ?? null);
  }
  for (const { was, now } of changes(settling, TIME_LOGS))
    for (const row of [was, now]) if (row) add(linkedId(row.fields.Project, PROJECTS));
  for (const { id, was, now } of changes(settling, PROJECTS)) if (now && !was) add(id);
  for (const id of touched) {
    const project = settling.after.get(PROJECTS)?.records.get(id);
    if (!project) continue;
    let minutes = 0;
    let billable = 0;
    for (const { fields } of projectRows(settling.after.get(TIME_LOGS)?.records ?? NONE, id)) {
      minutes += Number(fields.Minutes ?? 0);
      if (fields.Billable === true) billable += Number(fields.Minutes ?? 0);
    }
    const values: Record<string, FieldValue> = {
      Progress: progressOf(projectTasks(settling.after.get("Tasks")?.records ?? NONE, id)),
      Logged_Hours: hoursOf(minutes),
      Billable_Hours: hoursOf(billable),
    };
    if (Object.entries(values).every(([name, value]) => project.fields[name] === value)) continue;
    settling.writable(PROJECTS).set(id, { ...project, fields: { ...project.fields, ...values } });
  }
}
