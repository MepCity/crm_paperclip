import type { FieldDefinition, FieldValue, ModuleMetadata, RecordData } from "@crm/core/records";
import type { BusinessCardField } from "@/components/records/detail/business-card";
import type { DetailFieldEntry, DetailSection } from "@/components/records/detail/details-card";
import { addressSubfieldApiNames } from "@/lib/records/composite-address";
import { buildCompositeAddressDetailFields } from "@/lib/records/composite-address-detail";
import {
  LEADS_DETAIL_FIELD_API_NAMES,
  LEADS_DETAIL_FIELD_LABELS,
  LEADS_DETAIL_SECTION_LABELS,
  LEADS_OVERVIEW_SKIPPED_SECTIONS,
} from "./leads-detail.constants";

function fieldOnRecord(record: RecordData, apiName: string): FieldValue | undefined {
  if (!Object.hasOwn(record.fields, apiName)) return undefined;
  return record.fields[apiName];
}

function withDetailLabel(field: FieldDefinition): FieldDefinition {
  const override = LEADS_DETAIL_FIELD_LABELS[field.apiName];
  return override ? { ...field, label: override } : field;
}

function isDetailVisible(field: FieldDefinition, record: RecordData): boolean {
  if (!field.views.view) return false;
  return Object.hasOwn(record.fields, field.apiName);
}

export function buildLeadsBusinessCardFields(
  module: ModuleMetadata,
  record: RecordData,
): BusinessCardField[] {
  const byName = new Map(module.fields.map((field) => [field.apiName, field]));
  const rows: BusinessCardField[] = [];
  for (const apiName of module.businessCardFields) {
    const field = byName.get(apiName);
    if (!field || !isDetailVisible(field, record)) continue;
    const value = fieldOnRecord(record, apiName) ?? null;
    rows.push({ field: withDetailLabel(field), value, ...callActionFor(apiName, value) });
  }
  return rows;
}

/** A filled Phone row offers Call beside the number, as on the Contact page. */
function callActionFor(apiName: string, value: FieldValue): { callAction?: true } {
  return apiName === "Phone" && value ? { callAction: true } : {};
}

function auditTimestampForField(record: RecordData, apiName: string): string | null | undefined {
  if (apiName === LEADS_DETAIL_FIELD_API_NAMES.Created_By) {
    return fieldOnRecord(record, LEADS_DETAIL_FIELD_API_NAMES.Created_Time) as string | null;
  }
  if (apiName === LEADS_DETAIL_FIELD_API_NAMES.Modified_By) {
    return fieldOnRecord(record, LEADS_DETAIL_FIELD_API_NAMES.Modified_Time) as string | null;
  }
  return undefined;
}

function buildLeadInformationSection(
  section: ModuleMetadata["layout"][number],
  module: ModuleMetadata,
  record: RecordData,
): DetailSection {
  const byName = new Map(module.fields.map((field) => [field.apiName, field]));
  const fields: DetailFieldEntry[] = [];
  section.columns.forEach((column, columnIndex) => {
    const columnKey: DetailFieldEntry["column"] = columnIndex === 0 ? "left" : "right";
    for (const apiName of column) {
      const field = byName.get(apiName);
      if (!field || !isDetailVisible(field, record)) continue;
      const value = fieldOnRecord(record, apiName) ?? null;
      fields.push({
        column: columnKey,
        field: withDetailLabel(field),
        value,
        ...callActionFor(apiName, value),
        auditTimestamp: auditTimestampForField(record, apiName),
      });
    }
  });
  return { id: section.id, title: section.label, fields };
}

function buildAddressSection(
  section: ModuleMetadata["layout"][number],
  module: ModuleMetadata,
  record: RecordData,
): DetailSection {
  return {
    id: section.id,
    title: section.label,
    fields: [
      ...buildCompositeAddressDetailFields(
        [{ parentApiName: LEADS_DETAIL_FIELD_API_NAMES.Address }],
        module.fields,
        record,
        withDetailLabel,
      ),
      ...buildLeadInformationSection(section, module, record).fields.filter(
        (entry) =>
          entry.field.apiName !== LEADS_DETAIL_FIELD_API_NAMES.Address &&
          !addressSubfieldApiNames(LEADS_DETAIL_FIELD_API_NAMES.Address).includes(
            entry.field.apiName,
          ),
      ),
    ],
  };
}

function buildDescriptionSection(
  section: ModuleMetadata["layout"][number],
  module: ModuleMetadata,
  record: RecordData,
): DetailSection {
  const byName = new Map(module.fields.map((field) => [field.apiName, field]));
  const fields: DetailFieldEntry[] = [];
  for (const apiName of section.fields) {
    const field = byName.get(apiName);
    if (!field || !isDetailVisible(field, record)) continue;
    fields.push({
      column: "full",
      field: withDetailLabel(field),
      value: fieldOnRecord(record, apiName) ?? null,
    });
  }
  return { id: section.id, title: section.label, fields };
}

export function buildLeadsDetailSections(
  module: ModuleMetadata,
  record: RecordData,
): DetailSection[] {
  const sections: DetailSection[] = [];
  for (const section of module.layout) {
    if (LEADS_OVERVIEW_SKIPPED_SECTIONS.has(section.label)) continue;
    if (section.label === LEADS_DETAIL_SECTION_LABELS.leadInformation) {
      sections.push(buildLeadInformationSection(section, module, record));
      continue;
    }
    if (section.label === LEADS_DETAIL_SECTION_LABELS.addressInformation) {
      sections.push(buildAddressSection(section, module, record));
      continue;
    }
    if (section.label === LEADS_DETAIL_SECTION_LABELS.descriptionInformation) {
      sections.push(buildDescriptionSection(section, module, record));
      continue;
    }
    sections.push(buildLeadInformationSection(section, module, record));
  }
  return sections;
}
