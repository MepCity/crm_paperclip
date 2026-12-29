import { type FieldDefinition, type FieldValue, isCalculated, type RecordData } from "./contract";

/**
 * A checkbox is ticked or not, never empty. New records store one of the two. Records from before
 * that, and from before the field was added, may hold nothing there: that nothing is read and
 * compared as unticked, and nobody rewrites the record for it. Whatever is worked out while
 * reading keeps its own rules, and a value that a reader may not see stays away.
 */
export const isCheckbox = (field: Pick<FieldDefinition, "dataType" | "formula" | "rollup">) =>
  field.dataType === "boolean" && !isCalculated(field);

const known = new WeakMap<readonly FieldDefinition[], readonly string[]>();
export function checkboxNames(fields: readonly FieldDefinition[]): readonly string[] {
  const names = known.get(fields) ?? fields.filter(isCheckbox).map(({ apiName }) => apiName);
  known.set(fields, names);
  return names;
}

/** The value of a stored field as it is meant. */
export const storedValue = (
  field: Pick<FieldDefinition, "dataType" | "formula" | "rollup"> | undefined,
  value: FieldValue | undefined,
): FieldValue => value ?? (field && isCheckbox(field) ? false : null);

/** The stored values with every checkbox `names`; the same object when none was missing. */
export function withCheckboxes(
  fields: RecordData["fields"],
  names: readonly string[],
): RecordData["fields"] {
  let filled: Record<string, FieldValue> | undefined;
  for (const name of names)
    if (fields[name] == null) {
      filled ??= { ...fields };
      filled[name] = false;
    }
  return filled ?? fields;
}

/** What the checkboxes of a new record hold where its writer said nothing about them. */
export const newCheckboxes = (fields: readonly FieldDefinition[]): Record<string, FieldValue> =>
  Object.fromEntries(
    fields.filter(isCheckbox).map((field) => [field.apiName, field.defaultValue === true]),
  );
