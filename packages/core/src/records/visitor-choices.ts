import type { FieldDefinition, FieldValue, PicklistOption } from "./contract";
import { type FieldDependency, offeredOptions } from "./field-dependencies";

/** The options of one list on a form for somebody who has no account. */
export interface VisitorChoices {
  options: readonly Pick<PicklistOption, "displayValue" | "storedValue">[];
  /** Only for a parent the visitor fills in on the same form. */
  dependsOn?: Pick<FieldDependency, "parent" | "values">;
}

/**
 * What a visitor may choose for a list. A mapping is sent only when its parent is `asked` on the
 * form too; under any other parent the options are narrowed here by the value the record will have,
 * and the visitor learns neither that field nor its mapping.
 */
export function visitorChoices(
  field: Pick<FieldDefinition, "apiName" | "picklist">,
  dependency: Pick<FieldDependency, "parent" | "values" | "ordered"> | undefined,
  asked: ReadonlySet<string>,
  values: Readonly<Record<string, FieldValue | undefined>>,
): VisitorChoices {
  const follows = dependency !== undefined && asked.has(dependency.parent);
  const options =
    dependency && !follows
      ? offeredOptions([{ ...dependency, child: field.apiName }], field, values)
      : field.picklist;
  return {
    options: (options ?? []).map(({ displayValue, storedValue }) => ({
      displayValue,
      storedValue,
    })),
    ...(follows ? { dependsOn: { parent: dependency.parent, values: dependency.values } } : {}),
  };
}
