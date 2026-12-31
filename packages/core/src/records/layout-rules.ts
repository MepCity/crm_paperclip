import { withAddressParts } from "./address-fields";
import type { Criteria, FieldDefinition, RecordData } from "./contract";
import { type CriteriaRuntime, matches } from "./fixture/query";
import { changedField, criteriaFields, isEmptyValue } from "./validation-rules";

export interface LayoutRuleCondition {
  criteria: Criteria;
  /** Fields that are hidden unless a condition that shows them is met. */
  showFields: readonly string[];
  /** Sections hidden the same way, with the fields each one holds. */
  showSections: readonly { id: string; fields: readonly string[] }[];
  requireFields: readonly string[];
}

/** An active layout rule of a module. */
export interface LayoutRule {
  id: string;
  name: string;
  /** The field whose value the rule is about; part of every condition. */
  primaryField: string;
  conditions: readonly LayoutRuleCondition[];
}

export interface LayoutState {
  hidden: ReadonlySet<string>;
  required: ReadonlySet<string>;
}

type Fields = ReadonlyMap<string, FieldDefinition>;

const met = (
  condition: LayoutRuleCondition,
  record: RecordData,
  runtime: CriteriaRuntime,
  fields: Fields,
) =>
  // A field nobody knows would match everything.
  criteriaFields(condition.criteria).every((name) => fields.has(name)) &&
  matches(record, condition.criteria, runtime, fields);

/**
 * What the layout rules make of a record. A field or section that rules control is shown when any
 * condition that names it is met; a field has to be shown both by itself and by its section.
 * An address takes its parts along, except one nobody could do without: a part that is always
 * required, or that a rule decides by.
 */
export function layoutState(
  rules: readonly LayoutRule[],
  record: RecordData,
  runtime: CriteriaRuntime,
  fields: Fields,
): LayoutState {
  const shownFields = new Map<string, boolean>();
  const shownSections = new Map<string, { shown: boolean; fields: readonly string[] }>();
  const required = new Set<string>();
  for (const condition of rules.flatMap((rule) => rule.conditions)) {
    const applies = met(condition, record, runtime, fields);
    for (const name of condition.showFields)
      shownFields.set(name, applies || shownFields.get(name) === true);
    for (const section of condition.showSections)
      shownSections.set(section.id, {
        shown: applies || shownSections.get(section.id)?.shown === true,
        fields: section.fields,
      });
    if (applies) for (const name of condition.requireFields) required.add(name);
  }
  const named = new Set([
    ...[...shownFields].flatMap(([name, shown]) => (shown ? [] : [name])),
    ...[...shownSections.values()].flatMap((section) => (section.shown ? [] : section.fields)),
  ]);
  const needed = (name: string) =>
    fields.get(name)?.required || rules.some(({ primaryField }) => primaryField === name);
  const hidden = new Set(
    [...withAddressParts(named, fields)].filter((name) => named.has(name) || !needed(name)),
  );
  for (const name of hidden) required.delete(name);
  return { hidden, required };
}

/**
 * Empty fields a write has to fill. A stored record is asked only when the write changes a field
 * of a condition that is now met, or empties a field that the condition requires.
 */
export function missingFields(
  rules: readonly LayoutRule[],
  after: RecordData,
  before: RecordData | undefined,
  runtime: CriteriaRuntime,
  fields: Fields,
): readonly string[] {
  const { required } = layoutState(rules, after, runtime, fields);
  const changed = (name: string) => !before || changedField(before.fields, after.fields, name);
  const missing = rules
    .flatMap((rule) => rule.conditions)
    .filter((condition) => condition.requireFields.length && met(condition, after, runtime, fields))
    .flatMap((condition) => {
      const asked = criteriaFields(condition.criteria).some(changed);
      return condition.requireFields.filter(
        (name) =>
          required.has(name) && isEmptyValue(after.fields[name]) && (asked || changed(name)),
      );
    });
  return [...new Set(missing)];
}

/** Fields whose value decides whether other fields are required; they cannot be mass updated. */
export const requirementFields = (rules: readonly LayoutRule[] = []): readonly string[] => [
  ...new Set(
    rules.flatMap((rule) =>
      rule.conditions.flatMap((condition) =>
        condition.requireFields.length ? criteriaFields(condition.criteria) : [],
      ),
    ),
  ),
];
