import type { z } from "zod";
import { type FieldErrors, ValidationError } from "../errors";
import { clean, UnusableValueError } from "../functions/values";
import type { FieldDefinition } from "../records/contract";
import { validateCriteria } from "../records/fixture/query";
import { acceptsFieldValue } from "../records/fixture/validation";
import {
  type ActionItem,
  type AssignmentRuleInput,
  assignmentInputSchema,
  isRuleWritable,
  type RuleAction,
  type WorkflowRuleInput,
  workflowInputSchema,
} from "./model";
import { criteriaFromPattern, PatternError, type RuleCriteria } from "./pattern";

type Problems = Record<string, string[]>;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success)
    try {
      return clean(result.data) as T;
    } catch (error) {
      if (!(error instanceof UnusableValueError)) throw error;
      throw new ValidationError({ rule: ["invalid"] });
    }
  const problems: Problems = {};
  for (const issue of result.error.issues) {
    const path = issue.path.join(".") || "rule";
    problems[path] = [...(problems[path] ?? []), "invalid"];
  }
  throw new ValidationError(problems);
}

export function finish(problems: Problems): void {
  if (Object.keys(problems).length) throw new ValidationError(problems as FieldErrors);
}

export function criteriaProblem(
  criteria: RuleCriteria,
  fields: ReadonlyMap<string, FieldDefinition>,
): string | null {
  try {
    validateCriteria(criteriaFromPattern(criteria), fields);
    return null;
  } catch (error) {
    if (error instanceof PatternError) return `pattern_${error.reason}`;
    if (error instanceof ValidationError) return "criteria";
    throw error;
  }
}

/** Why a value cannot be stored in a field, before any record is involved. */
function valueProblem(
  field: FieldDefinition | undefined,
  value: Extract<RuleAction, { kind: "field_update" }>["value"],
): string | null {
  if (!field || !isRuleWritable(field)) return "field";
  if (value === null || value === "") return field.required ? "required" : null;
  switch (field.dataType) {
    case "multiselectpicklist":
      return Array.isArray(value) &&
        value.every((item) => field.picklist?.some((option) => option.storedValue === item))
        ? null
        : "value";
    case "bigint":
    case "lookup":
      return acceptsFieldValue(field, value) ? null : "value";
    case "integer":
      return Number.isSafeInteger(value) ? null : "value";
    case "currency":
    case "double":
      return typeof value === "number" ? null : "value";
    case "boolean":
      return typeof value === "boolean" ? null : "value";
    case "picklist":
      return field.picklist?.some((option) => option.storedValue === value) ? null : "value";
    case "date":
      return typeof value === "string" && DAY.test(value) && Number.isFinite(Date.parse(value))
        ? null
        : "value";
    case "datetime":
      return typeof value === "string" && Number.isFinite(Date.parse(value)) ? null : "value";
    default:
      return typeof value === "string" && value.length <= (field.maxLength ?? 32_000)
        ? null
        : "value";
  }
}

/** Why the module's fields do not fit an action. */
export function actionProblem(
  action: ActionItem,
  fields: ReadonlyMap<string, FieldDefinition>,
): string | null {
  if (action.kind === "field_update") return valueProblem(fields.get(action.field), action.value);
  if (action.kind === "webhook" && action.fields.some((name) => !fields.has(name))) return "field";
  return null;
}

/** What can still be done for a record that is gone. */
export const AFTER_DELETE: readonly RuleAction["kind"][] = [
  "create_task",
  "notification",
  "email",
  "webhook",
];

export function parseWorkflow(
  input: unknown,
  moduleFields: readonly FieldDefinition[],
): WorkflowRuleInput {
  const rule = parse(workflowInputSchema, input);
  const fields = new Map(moduleFields.map((field) => [field.apiName, field]));
  const problems: Problems = {};
  const add = (path: string, code: string | null) => {
    if (code) problems[path] = [code];
  };
  const isDay = (name: string) => ["date", "datetime"].includes(fields.get(name)?.dataType ?? "");
  const { trigger } = rule;
  if (trigger.kind === "field")
    trigger.fields.forEach(({ field }, index) => {
      if (!fields.has(field)) add(`trigger.fields.${index}`, "field");
    });
  if (trigger.kind === "date" && !isDay(trigger.field)) add("trigger.field", "field");
  const deleting = trigger.kind === "record" && trigger.on === "delete";
  const checkActions = (actions: readonly ActionItem[], path: string) =>
    actions.forEach((action, index) => {
      const at = `${path}.${index}`;
      // The kind of a saved action is looked up where it is stored.
      if (deleting && action.kind !== "saved" && !AFTER_DELETE.includes(action.kind))
        add(at, "deleted_record");
      add(at, actionProblem(action, fields));
    });
  rule.branches.forEach((branch, index) => {
    const at = `branches.${index}`;
    if (branch.criteria) add(`${at}.criteria`, criteriaProblem(branch.criteria, fields));
    // A condition after "all records" would never be reached.
    else if (index < rule.branches.length - 1) add(`${at}.criteria`, "unreachable");
    checkActions(branch.actions, `${at}.actions`);
    branch.scheduled.forEach((scheduled, position) => {
      const path = `${at}.scheduled.${position}`;
      if (deleting) add(path, "deleted_record");
      if (scheduled.from === "trigger") {
        if (scheduled.direction === "before") add(path, "before_trigger");
      } else if (!isDay(scheduled.from)) add(path, "field");
      checkActions(scheduled.actions, `${path}.actions`);
    });
  });
  finish(problems);
  return rule;
}

export function parseAssignment(
  input: unknown,
  moduleFields: readonly FieldDefinition[],
): AssignmentRuleInput {
  const rule = parse(assignmentInputSchema, input);
  const fields = new Map(moduleFields.map((field) => [field.apiName, field]));
  const problems: Problems = {};
  rule.entries.forEach(({ criteria }, index) => {
    const problem = criteria
      ? criteriaProblem(criteria, fields)
      : index < rule.entries.length - 1
        ? "unreachable"
        : null;
    if (problem) problems[`entries.${index}.criteria`] = [problem];
  });
  if (new Set(rule.entries.map((entry) => entry.id)).size !== rule.entries.length)
    problems.entries = ["invalid"];
  if (rule.active && rule.entries.length === 0 && !rule.defaultOwnerId)
    problems.entries = ["required"];
  finish(problems);
  return rule;
}
