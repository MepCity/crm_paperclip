import type { Criteria, FieldDefinition, RecordData } from "./contract";
import { type CriteriaRuntime, matches } from "./fixture/query";
import { sameValue } from "./same-value";

/** When a rule is asked: for a new record, for a changed one, or for both. */
export const RULE_OCCASIONS = ["create_edit", "create", "edit"] as const;
export type RuleOccasion = (typeof RULE_OCCASIONS)[number];

/** An active rule of a module. The criteria describe the data that is refused. */
export interface ValidationRule {
  id: string;
  /** Field that carries the message. */
  field: string;
  criteria: Criteria;
  message: string;
  executesOn: RuleOccasion;
}

export function criteriaFields(criteria: Criteria): readonly string[] {
  return "group" in criteria ? criteria.group.flatMap(criteriaFields) : [criteria.field];
}

/** The fields of the conditions that hold, so of alternatives only those that are met. */
export function metFields(
  criteria: Criteria,
  ...on: [
    record: RecordData,
    runtime: CriteriaRuntime,
    fields: ReadonlyMap<string, FieldDefinition>,
  ]
): readonly string[] {
  const [record, runtime, fields] = on;
  if (!matches(record, criteria, runtime, fields)) return [];
  return "group" in criteria
    ? criteria.group.flatMap((child) => metFields(child, ...on))
    : [criteria.field];
}

/** The same criteria with every field renamed, between stable ids and API names. */
export function renameCriteria(criteria: Criteria, name: (field: string) => string): Criteria {
  return "group" in criteria
    ? { ...criteria, group: criteria.group.map((child) => renameCriteria(child, name)) }
    : { ...criteria, field: name(criteria.field) };
}

/** The fields whose change makes a rule look at a record again. */
export const ruleFields = (rule: Pick<ValidationRule, "field" | "criteria">): readonly string[] => [
  ...new Set([rule.field, ...criteriaFields(rule.criteria)]),
];

export const isEmptyValue = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  value === "" ||
  (Array.isArray(value) && value.length === 0);

/** Whether a write changed a field; an absent, null or blank value is the same nothing. */
export function changedField(
  before: RecordData["fields"],
  after: RecordData["fields"],
  name: string,
): boolean {
  const [was, now] = [before[name], after[name]];
  if (isEmptyValue(was) && isEmptyValue(now)) return false;
  const id = (value: unknown) =>
    // A link carries the name of its record, which may differ between two reads.
    typeof value === "object" && value !== null && "id" in value ? value.id : value;
  return !sameValue(id(was), id(now));
}

/**
 * Rules a write breaks. Without `before` the record is new. A stored record that already broke a
 * rule keeps accepting edits, as long as they leave the fields of that rule alone.
 */
export function brokenRules(
  rules: readonly ValidationRule[],
  after: RecordData,
  before: RecordData | undefined,
  runtime: CriteriaRuntime,
  fields: ReadonlyMap<string, FieldDefinition>,
): readonly ValidationRule[] {
  return rules.filter((rule) => {
    if (rule.executesOn === (before ? "create" : "edit")) return false;
    const names = ruleFields(rule);
    // A field nobody knows would match everything and block the module.
    if (names.some((name) => !fields.has(name))) return false;
    if (before && !names.some((name) => changedField(before.fields, after.fields, name)))
      return false;
    return matches(after, rule.criteria, runtime, fields);
  });
}
