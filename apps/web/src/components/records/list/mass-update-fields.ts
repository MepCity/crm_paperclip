import type { FieldDefinition, ModuleMetadata } from "@crm/core/records";
import { requirementFields } from "@crm/core/records/layout-rules";
import { ruleFields } from "@crm/core/records/validation-rules";

/**
 * Mass-update eligible fields in layout order (first occurrence per api name). A field of a
 * validation rule, or one that decides what a layout rule requires, is left out: the value has to
 * be checked against each record.
 */
export function massUpdateFieldsInLayoutOrder(metadata: ModuleMetadata): FieldDefinition[] {
  const byName = new Map(metadata.fields.map((field) => [field.apiName, field]));
  const ordered: FieldDefinition[] = [];
  const seen = new Set<string>([
    ...(metadata.validationRules?.flatMap(ruleFields) ?? []),
    ...requirementFields(metadata.layoutRules),
  ]);
  for (const section of metadata.layout) {
    for (const column of section.columns) {
      for (const name of column.flat()) {
        if (seen.has(name)) continue;
        const field = byName.get(name);
        if (!field?.massUpdate) continue;
        ordered.push(field);
        seen.add(name);
      }
    }
  }
  return ordered;
}
