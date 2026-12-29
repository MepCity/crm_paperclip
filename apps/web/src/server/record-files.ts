import { LocalDiskBlobStore, openRecordFile, uploadRecordFile } from "@crm/core/attachments";
import { errorText, NotFoundError, ValidationError } from "@crm/core/errors";
import {
  type FieldDefinition,
  isFileField,
  isImageField,
  MAX_FIELD_FILE_BYTES,
  type OrgContext,
  type RecordData,
  type RecordFile,
  subformColumns,
} from "@crm/core/records";
import { filesOf } from "@crm/core/records/fixture";
import { getKioskRunner } from "@/lib/kiosks";
import { getRecordService } from "@/lib/records";
import { fileResponse } from "@/server/mail/files";
import { acceptUpload, readUpload } from "@/server/upload";
import { getWizards } from "@/server/wizards";

const blobs = () => new LocalDiskBlobStore();

/** The image or file field that `path` names: a field, or `Subform.Column`; and if it is locked. */
function fileField(
  fields: readonly FieldDefinition[],
  path: string | undefined,
): { field: FieldDefinition; readOnly: boolean } | undefined {
  const [name, column] = (path ?? "").split(".");
  const field = fields.find((candidate) => candidate.apiName === name);
  const target =
    field && column ? subformColumns(field).find(({ apiName }) => apiName === column) : field;
  return target && (isFileField(target) || isImageField(target))
    ? { field: target, readOnly: Boolean(field?.readOnly || target.readOnly) }
    : undefined;
}

export async function uploadForField(
  ctx: OrgContext,
  module: string,
  path: string | undefined,
  request: Request,
): Promise<RecordFile> {
  const { fields } = await getRecordService(ctx).getModule(module);
  const found = fileField(fields, path);
  if (!found || found.readOnly) {
    const message = found
      ? errorText("uploadReadOnly", "This field is read-only.")
      : errorText("uploadField", "Name an image or file field.");
    throw new ValidationError({ field: [message] }, message);
  }
  const { size, ...upload } = readUpload(request);
  return acceptUpload(MAX_FIELD_FILE_BYTES, () =>
    uploadRecordFile(ctx, blobs(), { ...upload, expectedBytes: size }, isImageField(found.field)),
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
  return download(ctx, file);
}

/**
 * Reads a file of the caller's own wizard draft. What a draft names was never checked, so only a
 * file that the caller uploaded, and that no hidden field took over since, is given out.
 */
export async function readDraftFile(
  ctx: OrgContext,
  draftId: string,
  fileId: string,
): Promise<Response> {
  const wizards = getWizards();
  const draft = await wizards.draft(ctx, draftId);
  const { fields } = await getRecordService(ctx).getModule(
    await wizards.moduleOf(ctx, draft.wizardId),
  );
  const named = filesOf(fields, draft.values as RecordData["fields"]).some(
    ({ id }) => id === fileId,
  );
  const file = named ? await getRecordService(ctx).ownFile(fileId) : undefined;
  if (!file) throw new NotFoundError();
  return download(ctx, file);
}

/** Uploads one file for an editable file input of the caller's active kiosk run. */
export async function uploadForKioskRun(
  ctx: OrgContext,
  runId: string,
  inputId: string | undefined,
  request: Request,
): Promise<RecordFile> {
  if (!inputId) throw new ValidationError({ input: ["Name a file input on the current screen."] });
  const { image } = await getKioskRunner().fileInputTarget(ctx, runId, inputId);
  const { size, ...upload } = readUpload(request);
  return acceptUpload(MAX_FIELD_FILE_BYTES, () =>
    uploadRecordFile(ctx, blobs(), { ...upload, expectedBytes: size }, image, {
      kioskRunId: runId,
    }),
  );
}

/** Reads a file that belongs to the caller's own kiosk run. */
export async function readKioskRunFile(
  ctx: OrgContext,
  runId: string,
  fileId: string,
): Promise<Response> {
  const file = await getKioskRunner().findRunFile(ctx, runId, fileId);
  if (!file) throw new NotFoundError();
  return download(ctx, file);
}

const download = async (ctx: OrgContext, { id, name, size, type }: RecordFile) =>
  fileResponse({ name, size, mediaType: type, body: await openRecordFile(ctx, blobs(), id) });
