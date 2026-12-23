import type { FieldDefinition, JsonObject } from "./contract";
import { isJsonObject } from "./json";

/** Limits of the reference CRM. */
export const MAX_FILE_FIELDS = 10;
export const MAX_FIELD_IMAGES = 10;
export const MAX_FIELD_FILES = 5;
export const MAX_FIELD_FILE_BYTES = 20_000_000;
/** The pictures the attachment rules know. */
export const IMAGE_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/gif"];
const FILE_FIELD_TYPES: ReadonlySet<string> = new Set(["imageupload", "fileupload"]);

/** How many files one record can hold in the field. */
export interface UploadFormat {
  maxFiles: number;
}

/** A stored file of a record. The server fills in everything but the id. */
export type RecordFile = JsonObject & { id: string; name: string; size: number; type: string };

export const isFileField = (field: Pick<FieldDefinition, "dataType">): boolean =>
  FILE_FIELD_TYPES.has(field.dataType);

/** The most files a field of the type can allow. */
export const maxFilesOf = (dataType: string): number =>
  dataType === "imageupload" ? MAX_FIELD_IMAGES : MAX_FIELD_FILES;

export const recordFiles = (value: unknown): readonly RecordFile[] =>
  Array.isArray(value)
    ? value.filter((item): item is RecordFile => isJsonObject(item) && typeof item.id === "string")
    : [];

export const fileNames = (value: unknown): string =>
  recordFiles(value)
    .map((file) => file.name)
    .join(", ");
