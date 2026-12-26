import type { ModuleMetadata, RecordData } from "@crm/core/records";
import type { BusinessCardField } from "@/components/records/detail/business-card";
import type { DetailFieldEntry, DetailSection } from "@/components/records/detail/details-card";
import { lineItemDetailSection } from "@/components/records/line-items";

const FULL_WIDTH = ["Terms and Conditions", "Description Information"];

export function inventoryBusinessCard(names: readonly string[]) {
  return (module: ModuleMetadata, record: RecordData): BusinessCardField[] =>
    names.flatMap((name) => {
      const field = module.fields.find((candidate) => candidate.apiName === name);
      if (!field?.views.view || !Object.hasOwn(record.fields, name)) return [];
      return [{ field, value: record.fields[name] ?? null }];
    });
}

/**
 * Sections come from the service layout. A document's product lines are drawn by the shared
 * line-item table; `subforms` draws any other list of rows.
 */
export function buildInventoryDetailSections(
  module: ModuleMetadata,
  record: RecordData,
  subforms: Readonly<Record<string, (record: RecordData, title: string) => DetailSection>> = {},
): DetailSection[] {
  const byName = new Map(module.fields.map((field) => [field.apiName, field]));
  return module.layout.flatMap((section) => {
    // The picture is drawn by the record header, not as a field.
    if (
      section.fields.length &&
      section.fields.every((name) => byName.get(name)?.dataType === "profileimage")
    )
      return [];
    const items = section.fields.find((name) => {
      const field = byName.get(name);
      return field?.dataType === "subform" && !field.subform;
    });
    if (items) {
      if (!Object.hasOwn(record.fields, items)) return [];
      const detail =
        subforms[items]?.(record, section.label) ??
        lineItemDetailSection(record, items, section.label);
      return [{ ...detail, id: section.id }];
    }
    const fields: DetailFieldEntry[] = [];
    section.columns.forEach((column, index) => {
      for (const name of column) {
        const field = byName.get(name);
        if (!field?.views.view || !Object.hasOwn(record.fields, name)) continue;
        const timestamp =
          name === "Created_By"
            ? record.fields.Created_Time
            : name === "Modified_By"
              ? record.fields.Modified_Time
              : undefined;
        fields.push({
          column:
            section.columnCount === 1 || FULL_WIDTH.includes(section.label)
              ? "full"
              : index === 0
                ? "left"
                : "right",
          field,
          value: record.fields[name] ?? null,
          auditTimestamp: typeof timestamp === "string" ? timestamp : undefined,
        });
      }
    });
    return [{ id: section.id, title: section.label, fields }];
  });
}
