import type {
  FieldDefinition,
  LayoutSection,
  ListView,
  ModuleMetadata,
  PicklistOption,
} from "../contract";
import { organisationTaxes, taxLabel } from "../tax";
import { accountsPicklists } from "./accounts/picklists";

export interface ExportTable {
  fields: readonly Omit<FieldDefinition, "picklist">[];
  layout: readonly LayoutSection[];
  picklists: Readonly<Record<string, readonly PicklistOption[]>>;
  views: readonly ListView[];
}

const taxOptions: readonly PicklistOption[] = organisationTaxes.map((tax) => ({
  displayValue: taxLabel(tax),
  storedValue: tax.name,
}));

/** Builds the published metadata of a module from its sanitized export table. */
export function buildExportModule(
  table: ExportTable,
  names: { apiName: string; singularLabel: string; pluralLabel: string },
  businessCardFields: readonly string[] = [],
) {
  const offered: Record<string, readonly PicklistOption[]> = {
    ...table.picklists,
    Country: accountsPicklists.Billing_Country ?? [],
    State: accountsPicklists.Billing_State ?? [],
    Billing_Country: accountsPicklists.Billing_Country ?? [],
    Billing_State: accountsPicklists.Billing_State ?? [],
    Shipping_Country: accountsPicklists.Billing_Country ?? [],
    Shipping_State: accountsPicklists.Billing_State ?? [],
    Tax: taxOptions,
    Header_Tax: taxOptions,
  };
  // Seeds walk these lists, so a list without a field would give records an unknown value.
  const picklists = Object.fromEntries(
    Object.entries(offered).filter(([name]) => table.fields.some((f) => f.apiName === name)),
  );
  const metadata: ModuleMetadata = {
    ...names,
    businessCardFields,
    fields: table.fields.map((field) => {
      const picklist = picklists[field.apiName];
      const wants = field.dataType === "picklist" || field.dataType === "multiselectpicklist";
      return {
        ...field,
        ...(field.apiName === "Tag" ||
        field.dataType === "multiselectpicklist" ||
        field.dataType === "subform"
          ? { acceptsJsonArray: true }
          : {}),
        ...(wants && picklist ? { picklist } : {}),
      } as FieldDefinition;
    }),
    layout: table.layout,
  };
  return { metadata, picklists, views: table.views };
}

/** Tells which field of a document holds its product lines. */
export function withProductLines<T extends { fields: readonly { apiName: string }[] }>(
  metadata: T,
  apiName: string,
): T {
  return {
    ...metadata,
    fields: metadata.fields.map((field) =>
      field.apiName === apiName ? { ...field, productLines: true } : field,
    ),
  };
}

/**
 * Fields the module's create layout makes mandatory although the field export does not flag
 * them. Marking them required here makes every write path enforce them.
 */
export function withLayoutRequired<
  T extends { fields: readonly { apiName: string; required: boolean }[] },
>(metadata: T, apiNames: readonly string[]): T {
  return {
    ...metadata,
    fields: metadata.fields.map((field) =>
      apiNames.includes(field.apiName) ? { ...field, required: true } : field,
    ),
  };
}
