import { errorText, ValidationError } from "../errors";
import { addDays } from "../format";
import type { ListQuery, RecordData, RecordId, RecordInput, RecordService } from "./contract";
import {
  dayDifference,
  dependenciesOf,
  linkedId,
  MAX_TEMPLATE_MILESTONES,
  MAX_TEMPLATE_TASKS,
  MILESTONES,
  milestoneOfTask,
  PROJECT_TEMPLATES,
  PROJECTS,
  TASK_DEPENDS,
  TASK_MILESTONE,
  TASK_ORDER,
  TASK_START,
  type TemplateMilestone,
  type TemplateTask,
  taskDays,
} from "./projects";

const PAGE = 100;
const whole = <T>(records: RecordService, work: () => Promise<T>): Promise<T> =>
  records.atomically ? records.atomically(work) : work();
const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value : null;
const order = (row: RecordData, field: string) => Number(row.fields[field] ?? 0);

async function allOf(
  records: RecordService,
  module: string,
  query: Pick<ListQuery, "viewId" | "filters">,
  most: number,
): Promise<RecordData[]> {
  const rows: RecordData[] = [];
  for (let page = 1; rows.length <= most; page += 1) {
    const result = await records.list(module, { ...query, page, perPage: PAGE });
    rows.push(...result.records);
    if (!result.moreRecords) break;
  }
  return rows;
}

/** Rows so that every one comes after the ones it waits for. The rows have no cycles. */
function inOrder(tasks: readonly TemplateTask[]): TemplateTask[] {
  const byKey = new Map(tasks.map((task) => [task.key, task]));
  const done = new Set<string>();
  const sorted: TemplateTask[] = [];
  const take = (task: TemplateTask) => {
    if (done.has(task.key)) return;
    done.add(task.key);
    for (const key of task.after) {
      const before = byKey.get(key);
      if (before) take(before);
    }
    sorted.push(task);
  };
  for (const task of tasks) take(task);
  return sorted;
}

/**
 * A project with the milestones and tasks of a template, at their distance from the first day of
 * the project. All of it is made or nothing; every rule of the modules applies to every row.
 */
export async function createProjectFromTemplate(
  records: RecordService,
  templateId: RecordId,
  input: RecordInput,
): Promise<RecordData> {
  const first = input.Start_Date;
  if (typeof first !== "string" || !first)
    throw new ValidationError({
      Start_Date: [errorText("requiredField", "This field is required.")],
    });
  return whole(records, async () => {
    const { fields: template } = await records.get(PROJECT_TEMPLATES, templateId);
    const milestones = (template.Milestones ?? []) as unknown as readonly TemplateMilestone[];
    const tasks = (template.Tasks ?? []) as unknown as readonly TemplateTask[];
    const project = await records.create(PROJECTS, {
      ...input,
      Budgeted_Hours: input.Budgeted_Hours ?? template.Budgeted_Hours ?? null,
      Description: input.Description ?? template.Description ?? null,
    });
    const milestoneIds = new Map<string, RecordId>();
    for (const [index, { key, name, due }] of milestones.entries()) {
      const made = await records.create(MILESTONES, {
        Milestone_Name: name,
        Project: { module: PROJECTS, id: project.id },
        Due_Date: due === null ? null : addDays(first, due),
        Sequence: index + 1,
      });
      milestoneIds.set(key, made.id);
    }
    const made = new Map<string, { id: RecordId; end: string | null }>();
    const place = new Map(tasks.map(({ key }, index) => [key, index + 1]));
    for (const task of inOrder(tasks)) {
      const before = task.after.flatMap((key) => made.get(key) ?? []);
      let start = task.start === null ? null : addDays(first, task.start);
      // Tasks that were finished early held nothing back when the template was saved.
      for (const { end } of before) if (start && end && start <= end) start = addDays(end, 1);
      const end = start && addDays(start, task.days - 1);
      const milestone = task.milestone && milestoneIds.get(task.milestone);
      const record = await records.create("Tasks", {
        Subject: task.subject,
        Status: "Not Started",
        What_Id: { module: PROJECTS, id: project.id },
        [TASK_MILESTONE]: milestone ? { module: MILESTONES, id: milestone } : null,
        [TASK_START]: start,
        Due_Date: end,
        [TASK_DEPENDS]: before.length ? before.map(({ id }) => id) : null,
        [TASK_ORDER]: place.get(task.key) ?? null,
        ...(task.priority ? { Priority: task.priority } : {}),
        Description: task.description,
      });
      made.set(task.key, { id: record.id, end });
    }
    return records.get(PROJECTS, project.id);
  });
}

/**
 * Keeps the plan of a project as a template: what is to be done and when, counted from the first
 * day of the project. People, states and time records stay behind.
 */
export async function saveProjectAsTemplate(
  records: RecordService,
  projectId: RecordId,
  { name, description }: { name: string; description?: string | null },
): Promise<RecordData> {
  return whole(records, async () => {
    const project = await records.get(PROJECTS, projectId);
    const of = (field: string) => ({ field, comparator: "equal" as const, value: projectId });
    const milestones = await allOf(
      records,
      MILESTONES,
      { viewId: "all-project-milestones", filters: of("Project") },
      MAX_TEMPLATE_MILESTONES,
    );
    const tasks = await allOf(
      records,
      "Tasks",
      { viewId: "all-tasks", filters: of("What_Id") },
      MAX_TEMPLATE_TASKS,
    );
    if (milestones.length > MAX_TEMPLATE_MILESTONES || tasks.length > MAX_TEMPLATE_TASKS)
      throw new ValidationError({
        Template_Name: [
          errorText(
            "projectTemplateSize",
            `A template holds up to ${MAX_TEMPLATE_TASKS} tasks and ${MAX_TEMPLATE_MILESTONES} milestones.`,
            { tasks: MAX_TEMPLATE_TASKS, milestones: MAX_TEMPLATE_MILESTONES },
          ),
        ],
      });
    milestones.sort((a, b) =>
      String(a.fields.Due_Date ?? "9").localeCompare(String(b.fields.Due_Date ?? "9")),
    );
    tasks.sort((a, b) => order(a, TASK_ORDER) - order(b, TASK_ORDER));
    const days = [
      project.fields.Start_Date,
      ...milestones.map(({ fields }) => fields.Due_Date),
      ...tasks.map(({ fields }) => taskDays(fields)?.start),
    ].filter((value): value is string => typeof value === "string" && value !== "");
    // Work may have begun before the first day the project names.
    const first = days.length ? days.reduce((a, b) => (b < a ? b : a)) : null;
    const known = new Set([...milestones, ...tasks].map(({ id }) => id));
    const plan = {
      Milestones: milestones.map(
        ({ id, fields }): TemplateMilestone => ({
          key: id,
          name: String(fields.Milestone_Name),
          due: first && fields.Due_Date ? dayDifference(first, String(fields.Due_Date)) : null,
        }),
      ),
      Tasks: tasks.map(({ id, fields }): TemplateTask => {
        const span = taskDays(fields);
        const milestone = milestoneOfTask(fields);
        return {
          key: id,
          subject: String(fields.Subject),
          milestone: milestone && known.has(milestone) ? milestone : null,
          start: first && span ? dayDifference(first, span.start) : null,
          days: span ? dayDifference(span.start, span.end) + 1 : 1,
          priority: text(fields.Priority),
          description: text(fields.Description),
          after: dependenciesOf(fields).filter((other) => known.has(other)),
        };
      }),
    };
    // A template has no masks, so masked hours stay behind like a value the person cannot see.
    const hours = (await records.getModule(PROJECTS)).fields.find(
      ({ apiName }) => apiName === "Budgeted_Hours",
    );
    return records.create(PROJECT_TEMPLATES, {
      Template_Name: name,
      Description: description?.trim() || null,
      Budgeted_Hours: hours?.masked ? null : (project.fields.Budgeted_Hours ?? null),
      ...(plan as unknown as RecordInput),
    });
  });
}

/** The project a record of the CRM would start: its name, its customer and the deal it is for. */
export function projectFrom(module: string, record: RecordData): RecordInput {
  const { id, fields } = record;
  if (module === "Accounts")
    return { Project_Name: text(fields.Account_Name), Account_Name: { module, id } };
  const account = linkedId(fields.Account_Name, "Accounts");
  return {
    Project_Name: text(fields.Deal_Name),
    Deal_Name: { module: "Deals", id },
    Account_Name: account ? { module: "Accounts", id: account } : null,
    // The page of a deal may hold a mask in its place.
    Budget: typeof fields.Amount === "number" ? fields.Amount : null,
  };
}
