import type { FieldDefinition, FieldValue, RecordData, RecordId } from "@crm/core/records";
import { isRestrictedId } from "@crm/core/records/restricted";

const isHiddenLink = (value: FieldValue) =>
  typeof value === "object" && value !== null && "id" in value && isRestrictedId(value.id);

export function valuesConflict(values: readonly FieldValue[]): boolean {
  const keys = values.map(fieldValueKey);
  const nonEmpty = keys.filter((key) => key !== "");
  if (nonEmpty.length <= 1) return false;
  // Two links the user cannot see may differ although they read the same.
  if (values.some(isHiddenLink)) return true;
  return new Set(nonEmpty).size > 1;
}

export function fieldValueKey(value: FieldValue | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return JSON.stringify(value);
  return JSON.stringify(value);
}

export const SYSTEM_MANAGED_FIELDS: ReadonlySet<string> = new Set([
  "id",
  "Full_Name",
  "Created_By",
  "Modified_By",
  "Created_Time",
  "Modified_Time",
  "Last_Activity_Time",
  "Converted_Date_Time",
  "Lead_Conversion_Time",
  "Lead_Status_Modified_Time",
]);

export function isMergeValueSelectable(
  field: FieldDefinition,
  fixedFields: readonly string[] = [],
): boolean {
  if (field.readOnly || fixedFields.includes(field.apiName)) return false;
  if (SYSTEM_MANAGED_FIELDS.has(field.apiName)) return false;
  if (field.views && !field.views.edit) return false;
  return true;
}

export function comparisonFields(
  fields: readonly FieldDefinition[],
  records: readonly RecordData[],
): FieldDefinition[] {
  return fields.filter((field) => {
    if (field.apiName === "id") return false;
    return records.some((record) => fieldValueKey(record.fields[field.apiName]) !== "");
  });
}

/**
 * Which record each field not kept from the master comes from. Only ids travel: the server copies
 * the stored values, so links the user cannot see are taken over too.
 */
export function buildMergeSources(
  fields: readonly FieldDefinition[],
  records: readonly RecordData[],
  choices: Readonly<Record<string, RecordId>>,
  masterId: RecordId,
  fixedFields: readonly string[] = [],
): Record<string, RecordId> {
  const byId = new Map(records.map((record) => [record.id, record]));
  const sources: Record<string, RecordId> = {};
  for (const field of fields) {
    if (!isMergeValueSelectable(field, fixedFields)) continue;
    const sourceId = choices[field.apiName];
    if (!sourceId || sourceId === masterId) continue;
    if (byId.get(sourceId)?.fields[field.apiName] !== undefined) sources[field.apiName] = sourceId;
  }
  return sources;
}

export function defaultFieldChoices(
  fields: readonly FieldDefinition[],
  records: readonly RecordData[],
  masterId: RecordId,
  fixedFields: readonly string[] = [],
): Record<string, RecordId> {
  const choices: Record<string, RecordId> = {};
  for (const field of fields) {
    if (!isMergeValueSelectable(field, fixedFields)) continue;
    const masterValue = records.find((record) => record.id === masterId)?.fields[field.apiName];
    if (fieldValueKey(masterValue) !== "") {
      choices[field.apiName] = masterId;
      continue;
    }
    const fallback = records.find((record) => fieldValueKey(record.fields[field.apiName]) !== "");
    if (fallback) choices[field.apiName] = fallback.id;
  }
  return choices;
}
