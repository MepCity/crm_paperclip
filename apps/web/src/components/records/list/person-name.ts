import {
  type FormatOptions,
  NAME_PART_FIELDS,
  nameParts,
  PERSON_NAME,
  withoutSalutation,
} from "@crm/core/format";
import type { FieldDefinition, FieldValue, RecordData } from "@crm/core/records";

const NAME = PERSON_NAME;

/** What a list has to ask for besides its columns to leave the salutation out of names. */
export function listNameFields(
  columns: readonly string[],
  fields: readonly Pick<FieldDefinition, "apiName">[] | undefined,
): string[] {
  if (!columns.includes(NAME)) return [];
  return Object.values(NAME_PART_FIELDS).filter((name) =>
    fields?.some(({ apiName }) => apiName === name),
  );
}

/** Lists show the name of a person without the salutation; everything else shows it whole. */
export function listCellValue(
  record: Pick<RecordData, "fields">,
  field: string,
  value: FieldValue,
  format?: Pick<FormatOptions, "nameOrder">,
): FieldValue {
  return field === NAME && typeof value === "string"
    ? withoutSalutation(value, nameParts(record.fields), format?.nameOrder)
    : value;
}
