import { LocalDiskBlobStore, openRecordFile, uploadRecordFile } from "@crm/core/attachments";
import { NotFoundError, ValidationError } from "@crm/core/errors";
import {
  type FieldDefinition,
  isFileField,
  MAX_FIELD_FILE_BYTES,
  type OrgContext,
  type RecordFile,
  subformColumns,
} from "@crm/core/records";
import { filesOf } from "@crm/core/records/fixture";
import { getRecordService } from "@/lib/records";
import { fileResponse } from "@/server/mail/files";
import { acceptUpload, readUpload } from "@/server/upload";

const blobs = () => new LocalDiskBlobStore();

/** The image or file field that `path` names: a field, or `Subform.Column`. */
function fileField(
  fields: readonly FieldDefinition[],
  path: string | undefined,
): FieldDefinition | undefined {
  const [name, column] = (path ?? "").split(".");
  const field = fields.find((candidate) => candidate.apiName === name);
  const target =
    field && column ? subformColumns(field).find(({ apiName }) => apiName === column) : field;
  return target && isFileField(target) && !field?.readOnly && !target.readOnly ? target : undefined;
}

export async function uploadForField(
  ctx: OrgContext,
  module: string,
  path: string | undefined,
  request: Request,
): Promise<RecordFile> {
  const { fields } = await getRecordService(ctx).getModule(module);
  const field = fileField(fields, path);
  if (!field) throw new ValidationError({ field: ["Name an image or file field."] });
  const { size, ...upload } = readUpload(request);
  return acceptUpload(MAX_FIELD_FILE_BYTES, () =>
    uploadRecordFile(
      ctx,
      blobs(),
      { ...upload, expectedBytes: size },
      field.dataType === "imageupload",
    ),
  );
}

/** Reads the record as the member sees it, so a hidden field or record gives no file away. */
export async function readRecordFile(
  ctx: OrgContext,
  module: string,
  recordId: string,
  fileId: string,
): Promise<Response> {
  const records = getRecordService(ctx);
  const record = await records.get(module, recordId);
  const { fields } = await records.getModule(module);
  const file = filesOf(fields, record.fields).find(({ id }) => id === fileId);
  if (!file) throw new NotFoundError();
  return fileResponse({
    name: file.name,
    size: file.size,
    mediaType: file.type,
    body: await openRecordFile(ctx, blobs(), file.id),
  });
}
