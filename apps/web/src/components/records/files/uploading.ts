import type { RecordFile } from "@crm/core/records";

const PREFIX = "uploading-";

/** Holds the place of a file on its way to the server; a form with one cannot be saved yet. */
export const uploadingFile = (file: File): RecordFile => ({
  id: PREFIX + crypto.randomUUID(),
  name: file.name,
  size: file.size,
  type: file.type,
});

export const isUploading = (file: RecordFile): boolean => file.id.startsWith(PREFIX);
