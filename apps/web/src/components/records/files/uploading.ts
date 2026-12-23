import {
  type FieldDefinition,
  type FieldValue,
  isFileField,
  type RecordFile,
  recordFiles,
  subformColumns,
  subformRows,
} from "@crm/core/records";

const PREFIX = "uploading-";

/** Holds the place of a file on its way to the server; a form with one cannot be saved yet. */
export const uploadingFile = (file: File): RecordFile => ({
  id: PREFIX + crypto.randomUUID(),
  name: file.name,
  size: file.size,
  type: file.type,
});

export const isUploading = (file: RecordFile): boolean => file.id.startsWith(PREFIX);

/** Whether a file of the field, or of a row in it, is still on its way. */
export const hasUploads = (field: FieldDefinition, value: FieldValue | undefined): boolean =>
  isFileField(field)
    ? recordFiles(value).some(isUploading)
    : subformRows(field.subform && value).some((row) =>
        subformColumns(field).some(
          (column) => isFileField(column) && recordFiles(row[column.apiName]).some(isUploading),
        ),
      );
