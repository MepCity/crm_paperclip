import {
  type FieldDefinition,
  type FieldValue,
  isAddress,
  type ModuleMetadata,
  type RecordData,
} from "@crm/core/records";
import type { DetailFieldEntry, DetailSection } from "@/components/records/detail/details-card";
import { formatCompositeAddress } from "./composite-address";

export interface CompositeAddressDetailRule {
  parentApiName: string;
  parentLabel?: string;
  displayFieldApiNames?: readonly string[];
}

export function buildCompositeAddressDetailFields(
  rules: readonly CompositeAddressDetailRule[],
  moduleFields: readonly FieldDefinition[],
  record: RecordData,
  withDetailLabel: (field: FieldDefinition) => FieldDefinition = (field) => field,
): DetailFieldEntry[] {
  if (!rules.length) return [];
  const byName = new Map(moduleFields.map((field) => [field.apiName, field]));
  const activeValues = Object.fromEntries(
    Object.entries(record.fields).filter(([name]) => {
      const field = byName.get(name);
      return !field || field.views.view;
    }),
  );
  return rules.flatMap((rule) => {
    const addressField = byName.get(rule.parentApiName);
    if (addressField && !addressField.views.view) return [];
    if (!addressField && moduleFields.length > 0) return [];
    const field =
      addressField ??
      ({
        apiName: rule.parentApiName,
        label: rule.parentLabel ?? rule.parentApiName,
        dataType: "textarea",
        required: false,
        readOnly: false,
        unique: false,
        massUpdate: false,
        views: { view: true, create: true, edit: true, quickCreate: false },
      } satisfies FieldDefinition);
    const composite = formatCompositeAddress(
      rule.parentApiName,
      activeValues,
      rule.displayFieldApiNames,
    );
    return [
      {
        column: "full" as const,
        field: withDetailLabel(field),
        value: composite.length > 0 ? composite : null,
      },
    ];
  });
}

/** Populate addresses in layout order, including in sections that draw built-in fields specially. */
export function withCustomAddressDetails(
  sections: readonly DetailSection[],
  module: ModuleMetadata,
  record: RecordData,
): DetailSection[] {
  const addresses = module.fields.filter((field) => isAddress(field) && field.views.view);
  if (!addresses.length) return [...sections];
  const addressNames = new Set(addresses.map((field) => field.apiName));
  const parts = new Map<string, string[]>();
  for (const field of module.fields) {
    const part = field.addressPart;
    if (!field.views.view || !part || part.suffix.startsWith("Coordinates_")) continue;
    const names = parts.get(part.parent) ?? [];
    names.push(field.apiName);
    parts.set(part.parent, names);
  }
  return sections.map((section) => {
    const layout = module.layout.find(({ label }) => label === section.title);
    if (!layout) return section;
    const fields = [...section.fields];
    layout.columns.forEach((column, index) => {
      const addresses = buildCompositeAddressDetailFields(
        column
          .filter((name) => addressNames.has(name))
          .map((parentApiName) => ({
            parentApiName,
            displayFieldApiNames: parts.get(parentApiName) ?? [],
          })),
        module.fields,
        record,
      );
      for (const address of addresses) {
        const name = address.field.apiName;
        const at = fields.findIndex(({ field }) => field.apiName === name);
        const existing = fields[at];
        if (existing) {
          fields[at] = { ...existing, value: address.value };
          continue;
        }
        const later = column.slice(column.indexOf(name) + 1);
        const before = fields.findIndex(({ field }) => later.includes(field.apiName));
        fields.splice(before < 0 ? fields.length : before, 0, {
          ...address,
          column: layout.columnCount === 1 ? "full" : index === 0 ? "left" : "right",
        });
      }
    });
    return { ...section, fields };
  });
}

export function fieldOnRecord(record: RecordData, apiName: string): FieldValue | undefined {
  if (!Object.hasOwn(record.fields, apiName)) return undefined;
  return record.fields[apiName];
}
