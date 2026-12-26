import type { FieldDefinition, FieldValue, PicklistOption } from "./contract";
import { OPEN_PICKLIST_FIELDS } from "./picklist-policy";
import { changedField, isEmptyValue } from "./validation-rules";

/**
 * The options of `child` follow the value of `parent`. A parent value without an entry offers
 * every option of the child.
 */
export interface FieldDependency {
  parent: string;
  child: string;
  /** Stored child values by stored parent value; "no value" of the parent is `NO_CHOICE`. */
  values: Readonly<Record<string, readonly string[]>>;
  /** The child's options come in the order they are mapped in, not in the field's own order. */
  ordered?: true;
}

export const NO_CHOICE = "-None-";
/** The row of a mapping that a stored value belongs to; no value and "-None-" are the same. */
export const choiceKey = (value: unknown): string =>
  typeof value === "string" && value !== "" ? value : NO_CHOICE;

type Values = Readonly<Record<string, FieldValue | undefined>>;
const isNone = (value: unknown) => isEmptyValue(value) || value === NO_CHOICE;

/** What the parent's value allows; undefined allows everything. */
export function allowedValues(
  dependency: Pick<FieldDependency, "parent" | "values">,
  values: Values,
): readonly string[] | undefined {
  const key = choiceKey(values[dependency.parent]);
  const mapped = Object.hasOwn(dependency.values, key) ? dependency.values[key] : undefined;
  return mapped?.length ? mapped : undefined;
}

/** The options of a field for the values of a record. */
export function offeredOptions(
  dependencies: readonly FieldDependency[] | undefined,
  field: Pick<FieldDefinition, "apiName" | "picklist">,
  values: Values,
): readonly PicklistOption[] | undefined {
  const dependency = dependencies?.find(({ child }) => child === field.apiName);
  const allowed = dependency && allowedValues(dependency, values);
  if (!allowed || !field.picklist) return field.picklist;
  const kept = field.picklist.filter(
    ({ storedValue }) => storedValue === NO_CHOICE || allowed.includes(storedValue),
  );
  return dependency.ordered
    ? [...kept].sort((a, b) => allowed.indexOf(a.storedValue) - allowed.indexOf(b.storedValue))
    : kept;
}

/** The same field, offering only what the values of the record allow. */
export function offeredField<Field extends FieldDefinition>(
  dependencies: readonly FieldDependency[] | undefined,
  field: Field,
  values: Values,
): Field {
  const picklist = offeredOptions(dependencies, field, values);
  return !picklist || picklist === field.picklist ? field : { ...field, picklist };
}

/** Parents before their children, so that one pass settles a chain. */
export function inOrder(dependencies: readonly FieldDependency[]): readonly FieldDependency[] {
  const ordered: FieldDependency[] = [];
  const add = (dependency: FieldDependency, below: ReadonlySet<string>) => {
    if (ordered.includes(dependency) || below.has(dependency.child)) return;
    for (const other of dependencies)
      if (other.child === dependency.parent) add(other, new Set([...below, dependency.child]));
    ordered.push(dependency);
  };
  for (const dependency of dependencies) add(dependency, new Set());
  return ordered;
}

/** What is left of a child value under its parent: the value itself when it fits. */
function fitting(value: FieldValue, allowed: readonly string[]): FieldValue {
  if (Array.isArray(value)) {
    const kept = value.filter((item) => typeof item === "string" && allowed.includes(item));
    return kept.length === value.length ? value : kept.length ? kept : null;
  }
  return allowed.includes(String(value)) ? value : null;
}

/**
 * The child values that stop fitting when the parents in `changed` have the values given, chains
 * included. A form writes them together with the change, so that nobody saves them unseen.
 */
export function dependentWrites(
  dependencies: readonly FieldDependency[] | undefined,
  values: Values,
  changed: readonly string[],
): Record<string, FieldValue> {
  const writes: Record<string, FieldValue> = {};
  const moved = new Set(changed);
  for (const dependency of inOrder(dependencies ?? [])) {
    if (!moved.has(dependency.parent)) continue;
    const current = { ...values, ...writes };
    const value = current[dependency.child];
    const allowed = allowedValues(dependency, current);
    if (!allowed || value === undefined || isNone(value)) continue;
    const next = fitting(value, allowed);
    if (next === value) continue;
    writes[dependency.child] = next;
    moved.add(dependency.child);
  }
  return writes;
}

export interface DependencyMisfit {
  child: string;
  parent: string;
}

/**
 * Brings the child values of a write in line with their parents, in place. A dependency is looked
 * at when the write changes its parent or its child; a stored pair from before a mapping stays.
 * A value the writer chose is not replaced behind their back: it is returned as a misfit.
 */
export function settleDependencies(
  dependencies: readonly FieldDependency[],
  fields: Record<string, FieldValue>,
  before: Readonly<Record<string, FieldValue>> | undefined,
  input: Readonly<Record<string, FieldValue | undefined>>,
): { misfits: DependencyMisfit[]; cleared: string[] } {
  const misfits: DependencyMisfit[] = [];
  const cleared: string[] = [];
  for (const dependency of inOrder(dependencies)) {
    const { parent, child } = dependency;
    const value = fields[child];
    if (value === undefined || isNone(value)) continue;
    if (before && !changedField(before, fields, parent) && !changedField(before, fields, child))
      continue;
    const allowed = allowedValues(dependency, fields);
    if (!allowed) continue;
    const next = fitting(value, allowed);
    if (next === value) continue;
    if (Object.hasOwn(input, child) && !isNone(input[child])) misfits.push({ child, parent });
    else {
      fields[child] = next;
      cleared.push(child);
    }
  }
  return { misfits, cleared };
}

/** Fields the server fills or rules on its own, and address parts with their own country rule. */
const NOT_MAPPED: ReadonlySet<string> = new Set([
  "Tag",
  "Tax",
  "Header_Tax",
  "Currency",
  "Pipeline",
  "Country",
  "Billing_Country",
  "Shipping_Country",
  "Mailing_Country",
  "Other_Country",
]);

/** Whether a field can take part in a mapping. A list of several values can only follow. */
export function canDepend(
  module: string,
  field: Pick<
    FieldDefinition,
    "apiName" | "dataType" | "picklist" | "readOnly" | "formula" | "rollup" | "addressPart"
  >,
  as: "parent" | "child",
): boolean {
  return (
    (field.dataType === "picklist" ||
      (as === "child" && field.dataType === "multiselectpicklist")) &&
    Boolean(field.picklist?.length) &&
    !field.readOnly &&
    !field.formula &&
    !field.rollup &&
    !field.addressPart &&
    !NOT_MAPPED.has(field.apiName) &&
    !OPEN_PICKLIST_FIELDS.has(field.apiName) &&
    // The pipeline of a deal already says which stages it can have.
    !(as === "child" && module === "Deals" && field.apiName === "Stage")
  );
}

/** The values a parent can have, "no value" first: the rows of a mapping. */
export function parentChoices(field: Pick<FieldDefinition, "picklist">): readonly PicklistOption[] {
  const options = field.picklist ?? [];
  const none = options.find(({ storedValue }) => storedValue === NO_CHOICE) ?? {
    displayValue: NO_CHOICE,
    storedValue: NO_CHOICE,
  };
  return [none, ...options.filter((option) => option !== none)];
}
