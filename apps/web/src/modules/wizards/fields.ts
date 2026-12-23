import type { FieldDefinition, ModuleMetadata } from "@crm/core/records";
import { PRICE_RANGES_FIELD } from "@crm/core/records/price-books";
import {
  type AddressFormRule,
  addressRulesList,
  applySectionColumnOverrides,
  buildFormModel,
  type FormMode,
  type FormRules,
  formFields,
} from "@/components/records/form/form-model";
import {
  LINE_ITEM_EXTRA_FIELDS,
  LINE_ITEM_HEADER_FIELDS,
} from "@/components/records/line-items/line-item-model";
import { addressSubfieldApiNames } from "@/lib/records/composite-address";

/** Each module has this one layout; its id is part of a wizard, for the day there are more. */
export const layoutIdOf = (module: string) => `${module}:layout:default`;

export interface WizardFormFields {
  layoutId: string;
  /** What a screen can hold, in the order of the layout. */
  sections: { title: string; fields: string[] }[];
  companions: Record<string, string[]>;
  mandatory: string[];
}

/** Parts of an address in the order of the form. */
export const addressParts = (rule: AddressFormRule): string[] => [
  ...new Set([
    ...(rule.subfields ?? addressSubfieldApiNames(rule.field)).filter(
      (name) => name !== rule.coordinates,
    ),
    rule.latitude,
    rule.longitude,
  ]),
];

/** Side by side as people read them: the first of every column, then the second. */
const rowByRow = <T>(columns: readonly (readonly T[])[]): T[] =>
  Array.from({ length: Math.max(0, ...columns.map(({ length }) => length)) }).flatMap((_, row) =>
    columns.flatMap((column) => column.slice(row, row + 1)),
  );

/**
 * What the form of a module can ask on the screens of a wizard: the fields of its layout, where
 * the parts of an address, a salutation and the totals of product lines come with their field.
 */
export function wizardFormFields(
  metadata: ModuleMetadata,
  rules: FormRules,
  overrides?: Readonly<Record<string, readonly (readonly string[])[]>>,
): WizardFormFields {
  const byName = new Map(metadata.fields.map((field) => [field.apiName, field]));
  const companions: Record<string, string[]> = {};
  const accompany = (name: string, others: readonly string[]) => {
    const known = others.filter((other) => other !== name && byName.has(other));
    if (known.length) companions[name] = [...new Set([...(companions[name] ?? []), ...known])];
  };
  const inMode = (mode: FormMode) => {
    const sections = applySectionColumnOverrides(
      buildFormModel(metadata, mode, rules, rules.readOnlyFields),
      overrides ?? rules.fallbackColumns,
      metadata,
      mode,
      rules,
      rules.readOnlyFields,
    ).filter(({ label }) => !rules.omittedSections?.includes(label));
    return { sections, known: new Set(formFields(metadata, sections, mode, rules).map(named)) };
  };
  const modes = [inMode("create"), inMode("edit")];
  const known = new Set(modes.flatMap(({ known }) => [...known]));
  if (rules.prefix && known.has(rules.prefix.field))
    accompany(rules.prefix.field, [rules.prefix.prefix]);
  for (const rule of addressRulesList(rules))
    if (known.has(rule.field))
      accompany(
        rule.field,
        addressParts(rule).filter((name) => known.has(name)),
      );
  const lines = metadata.fields.find(
    (field) =>
      known.has(field.apiName) &&
      field.dataType === "subform" &&
      !field.subform &&
      field.apiName !== PRICE_RANGES_FIELD,
  );
  if (lines) accompany(lines.apiName, [...LINE_ITEM_HEADER_FIELDS, ...LINE_ITEM_EXTRA_FIELDS]);
  const taken = new Set(Object.values(companions).flat());
  const placed = new Set<string>();
  const sections = metadata.layout.flatMap(({ label }) => {
    const names = modes
      .flatMap(({ sections }) =>
        rowByRow(sections.find((section) => section.label === label)?.columns ?? []),
      )
      .filter(
        ({ apiName, dataType }) =>
          known.has(apiName) &&
          !taken.has(apiName) &&
          dataType !== "profileimage" &&
          !placed.has(apiName) &&
          placed.add(apiName),
      )
      .map(named);
    return names.length ? [{ title: label, fields: names }] : [];
  });
  return {
    layoutId: layoutIdOf(metadata.apiName),
    sections,
    companions,
    mandatory: metadata.fields
      .filter(
        (field) =>
          field.required &&
          !field.readOnly &&
          field.defaultValue === undefined &&
          // The server makes whoever saves the owner.
          field.apiName !== rules.owner &&
          (placed.has(field.apiName) || taken.has(field.apiName)),
      )
      .map(named),
  };
}

const named = ({ apiName }: Pick<FieldDefinition, "apiName">) => apiName;
