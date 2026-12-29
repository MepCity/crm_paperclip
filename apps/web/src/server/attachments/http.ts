import {
  ATTACHMENT_DOWNLOAD_HEADERS,
  BlobNotFoundError,
  type BlobStore,
  contentDispositionAttachment,
  type createUploadBatchRegistry,
  FilePolicyError,
  resolveAllowedType,
  type SelectionKind,
  selectionBudget,
} from "@crm/core/attachments";
import { isAttachmentParent } from "@crm/core/attachments/modules";
import type { DocumentContent } from "@crm/core/documents";
import { errorText, ForbiddenError, NotFoundError, ValidationError } from "@crm/core/errors";
import { toRecordInstant } from "@crm/core/format";
import {
  type FieldCriterion,
  type OrgContext,
  RECORD_PAGE_SIZES,
  type RecordData,
  type RecordService,
  type RecordWriteOptions,
} from "@crm/core/records";
import type { createFixtureAttachmentLifecycle } from "@crm/core/records/fixture";
import { canImport } from "@crm/core/transfer/types";
import { assertTransferPermission } from "@/lib/api/transfer-permission";
import { type ErrorLocalizer, encodeError } from "@/lib/api/wire/errors";
import { safeAttachmentUrl } from "@/lib/attachments/safe-url";

const PER_PAGE_DEFAULT = 20;
const PER_PAGE_MAX = 200;
/** Largest page size `records.list` accepts; a request window spans at most two of these. */
const INTERNAL_PAGE = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { "Cache-Control": "no-store" };
const MULTIPART_OVERHEAD = 64 * 1024;

/** Reads at most `limit` bytes; the stream is cancelled at the budget, never trusting Content-Length. */
async function readBounded(
  body: ReadableStream<Uint8Array<ArrayBuffer>> | null,
  limit: number,
): Promise<{ ok: true; body: Blob } | { ok: false }> {
  if (!body) return { ok: true, body: new Blob() };
  const reader = body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return { ok: false };
    }
    chunks.push(value);
  }
  return { ok: true, body: new Blob(chunks) };
}

export interface AttachmentDeps {
  ctx: OrgContext;
  records: RecordService;
  lifecycle: ReturnType<typeof createFixtureAttachmentLifecycle>;
  blobs: BlobStore;
  batches: ReturnType<typeof createUploadBatchRegistry>;
  memberNames: () => Promise<ReadonlyMap<string, string>>;
  sourceMemberIds: () => Promise<ReadonlySet<string>>;
  sourceRecords: () => RecordService;
  /** Current version of a Documents file the actor can open; anything else is not found. */
  readDocument: (id: string) => Promise<DocumentContent>;
  /** Largest file this caller sends or reads; without it only the rules of attachments hold. */
  maxFileBytes?: number | undefined;
  /** Renders failures in the user's language; English when absent. */
  errorLocalizer?: () => Promise<ErrorLocalizer>;
}

export interface AttachmentParams {
  module: string;
  recordId: string;
  attachmentId?: string;
}

function error(
  status: number,
  code: string,
  message: string,
  fields: Record<string, string[]> = {},
) {
  return Response.json(
    { code, details: { fields }, message, status: "error" },
    { status, headers: NO_STORE },
  );
}

const invalid = (field: string, message: string) =>
  error(400, "INVALID_DATA", "Check the highlighted fields.", { [field]: [message] });

function ok(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

function owner(id: unknown, names: ReadonlyMap<string, string>) {
  return typeof id === "string" ? { id, name: names.get(id) ?? "" } : null;
}

function row(record: RecordData, names: ReadonlyMap<string, string>) {
  const f = record.fields;
  return {
    id: record.id,
    File_Name: f.File_Name,
    Size: Number(f.Size),
    $type: f.$type,
    ...(f.$type === "link" ? { $link_url: f.$link_url } : {}),
    Created_Time: f.Created_Time,
    Modified_Time: f.Modified_Time,
    Created_By: owner(f.Created_By, names),
    Owner: owner(f.Owner, names),
  };
}

/** Parent existence/visibility; a missing, foreign or unsupported parent is a 404. */
async function requireParent(
  deps: Pick<AttachmentDeps, "records">,
  params: AttachmentParams,
): Promise<void> {
  if (!isAttachmentParent(params.module)) throw new NotFoundError();
  await deps.records.get(params.module, params.recordId);
}

async function requireAttachment(
  deps: AttachmentDeps,
  params: AttachmentParams,
): Promise<RecordData> {
  const record = await deps.records.get("Attachments", params.attachmentId ?? "");
  const parent = record.fields.Parent_Id;
  if (
    !parent ||
    typeof parent !== "object" ||
    !("module" in parent) ||
    parent.module !== params.module ||
    parent.id !== params.recordId
  )
    throw new NotFoundError();
  return record;
}

function positive(value: string | null, fallback: number): number | null {
  if (value === null) return fallback;
  return /^\d+$/.test(value) && Number(value) >= 1 && Number.isSafeInteger(Number(value))
    ? Number(value)
    : null;
}

async function list(deps: AttachmentDeps, params: AttachmentParams, url: URL): Promise<Response> {
  const page = positive(url.searchParams.get("page"), 1);
  const perPage = positive(url.searchParams.get("per_page"), PER_PAGE_DEFAULT);
  if (page === null) return invalid("page", "Send a positive page number.");
  if (perPage === null) return invalid("per_page", "Send a positive page size.");
  if (perPage > PER_PAGE_MAX)
    return invalid("per_page", `Send a page size of at most ${PER_PAGE_MAX}.`);
  const names = await deps.memberNames();
  const parent = { module: params.module, id: params.recordId };
  const query = {
    viewId: "all-attachments",
    filters: { field: "Parent_Id", comparator: "equal", value: parent } satisfies FieldCriterion,
  };
  // Use the requested size when the record port supports it. Other windows span at most
  // ceil(perPage / 100) + 1 internal pages.
  // List and count use the same scoped scan, which only includes ready attachments.
  const listSize = (RECORD_PAGE_SIZES as readonly number[]).includes(perPage)
    ? perPage
    : INTERNAL_PAGE;
  const start = (page - 1) * perPage;
  const end = start + perPage;
  const first = Math.floor(start / listSize) + 1;
  const last = Math.floor((end - 1) / listSize) + 1;
  const window: RecordData[] = [];
  let more = false;
  for (let next = first; next <= last; next++) {
    const result = await deps.records.list("Attachments", {
      ...query,
      page: next,
      perPage: listSize,
      sort: { field: "Created_Time", order: "desc" },
    });
    const base = (next - 1) * listSize;
    result.records.forEach((record, index) => {
      if (base + index >= start && base + index < end) window.push(record);
    });
    // Rows past this internal page, or past the window inside it, mean another page exists.
    more = result.moreRecords || base + result.records.length > end;
    if (!result.moreRecords) break;
  }
  const items = window
    .filter((record) => deps.lifecycle.isReady(record.id))
    .map((record) => row(record, names));
  // A fully not-ready window with more rows behind it must still say so (200, empty data).
  if (!items.length && !more) return new Response(null, { status: 204, headers: NO_STORE });
  const total = await deps.records.count("Attachments", query);
  return ok(200, {
    data: items,
    info: { page, per_page: perPage, count: items.length, total, more_records: more },
  });
}

function policyResponse(failure: FilePolicyError): Response {
  return failure.code === "too_large"
    ? error(413, "LIMIT_EXCEEDED", "The upload exceeds the allowed size.")
    : error(415, "TYPE_NOT_ALLOWED", "This file type is not allowed.");
}

const SOURCE_KEYS = ["Created_Time", "Modified_Time", "Created_By", "Modified_By", "Owner"];

async function readSource(parts: FormDataEntryValue[], deps: AttachmentDeps) {
  const fail = (key: string, ...text: Parameters<typeof errorText>): never => {
    throw new ValidationError({ [key]: [errorText(...text)] });
  };
  let raw: unknown;
  try {
    const part = parts[0];
    if (parts.length === 1 && part !== undefined)
      raw = JSON.parse(typeof part === "string" ? part : await part.text());
  } catch {
    // All malformed source parts use the same field error.
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return fail("source", "attachmentSourceJson", "Send one JSON object with the source values.");
  const input = raw as Record<string, unknown>;
  for (const key of Object.keys(input))
    if (!SOURCE_KEYS.includes(key))
      fail(key, "attachmentSourceKey", "This source field is not supported.");

  const now = new Date().toISOString().slice(0, -1);
  const time = (key: string) => {
    if (!Object.hasOwn(input, key)) return undefined;
    const value = input[key];
    const utc = typeof value === "string" ? toRecordInstant(value) : null;
    if (!utc || typeof value !== "string")
      return fail(key, "attachmentSourceTime", "Enter an ISO 8601 date and time with an offset.");
    // Normalizing an offset through Date only keeps milliseconds.
    const fraction = /\.(\d+)/.exec(value)?.[1] ?? "";
    const instant = `${utc.slice(0, 19)}.${fraction.replace(/0+$/, "").padEnd(3, "0")}`;
    if (instant > now)
      fail(key, "attachmentSourceFuture", "The source time cannot be in the future.");
    return `${instant}Z`;
  };
  const createdTime = time("Created_Time");
  const modifiedTime = time("Modified_Time");
  if (createdTime && modifiedTime && modifiedTime.slice(0, -1) < createdTime.slice(0, -1))
    fail("Modified_Time", "attachmentSourceOrder", "Modified time cannot be before created time.");

  const members = ["Created_By", "Modified_By", "Owner"].some((key) => Object.hasOwn(input, key))
    ? await deps.sourceMemberIds()
    : undefined;
  const member = (key: string) => {
    if (!Object.hasOwn(input, key)) return undefined;
    const value = input[key];
    return typeof value === "string" && members?.has(value)
      ? value
      : fail(key, "chooseMember", "Choose a member of this organization.");
  };
  const createdBy = member("Created_By");
  const modifiedBy = member("Modified_By");
  const owner = member("Owner");
  const options: RecordWriteOptions = {
    sourceTimes: {
      ...(createdTime === undefined ? {} : { createdTime }),
      ...(modifiedTime === undefined ? {} : { modifiedTime }),
    },
    ...(createdBy || modifiedBy
      ? {
          sourceActors: {
            ...(createdBy === undefined ? {} : { createdBy }),
            ...(modifiedBy === undefined ? {} : { modifiedBy }),
          },
        }
      : {}),
  };
  return { options, owner };
}

async function upload(deps: AttachmentDeps, params: AttachmentParams, request: Request) {
  await requireParent(deps, params);
  const kind: SelectionKind = params.module === "Notes" ? "note" : "record";
  const budget = selectionBudget(kind);
  const maxBytes = Math.min(budget.maxBytes, deps.maxFileBytes ?? budget.maxBytes);
  const maxAllowedBytes = maxBytes + MULTIPART_OVERHEAD;

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const parsedLength = Number(contentLengthHeader.trim());
    if (Number.isFinite(parsedLength) && parsedLength > maxAllowedBytes) {
      return error(413, "LIMIT_EXCEEDED", "The upload exceeds the allowed size.");
    }
  }

  const bounded = await readBounded(request.body, maxAllowedBytes);
  if (!bounded.ok) {
    return error(413, "LIMIT_EXCEEDED", "The upload exceeds the allowed size.");
  }

  let form: FormData;
  try {
    const contentType = request.headers.get("content-type") ?? "";
    form = await new Response(bounded.body, {
      headers: contentType ? { "content-type": contentType } : {},
    }).formData();
  } catch {
    return invalid("file", "Send a multipart form.");
  }
  const sourceParts = form.getAll("source");
  let audit: Awaited<ReturnType<typeof readSource>> | undefined;
  if (sourceParts.length) {
    if (!canImport(params.module)) throw new ForbiddenError();
    await assertTransferPermission(deps.ctx, params.module, "create");
    audit = await readSource(sourceParts, deps);
  }
  const files = form.getAll("file");
  const file = files[0];
  const url = form.get("attachmentUrl");
  const documentId = form.get("documentId");
  const hasFile = file instanceof File;
  const hasUrl = typeof url === "string" && url !== "";
  const hasDocument = typeof documentId === "string" && documentId !== "";
  if (files.length > 1 || [hasFile, hasUrl, hasDocument].filter(Boolean).length !== 1)
    return invalid("file", "Send exactly one file, one document or one attachment URL.");
  if (hasDocument && audit)
    throw new ValidationError({
      source: [
        errorText("attachmentSourceUpload", "Send source values with a file or link upload."),
      ],
    });
  const parent = { module: params.module, id: params.recordId };
  const records = audit ? deps.sourceRecords() : deps.records;

  if (hasUrl) {
    const validatedUrl = safeAttachmentUrl(url);
    if (!validatedUrl) return invalid("attachmentUrl", "Send a valid HTTP or HTTPS URL.");
    const input = {
      File_Name: validatedUrl,
      Size: "0",
      Parent_Id: parent,
      $type: "link",
      $link_url: validatedUrl,
      ...(audit?.owner === undefined ? {} : { Owner: audit.owner }),
    };
    const created = audit
      ? await records.create("Attachments", input, audit.options)
      : await records.create("Attachments", input);
    return ok(201, {
      data: [
        {
          code: "SUCCESS",
          details: { id: created.id, File_Name: validatedUrl, Size: 0, $type: "link" },
        },
      ],
    });
  }

  const batchHeader = request.headers.get("X-Upload-Batch");
  if (batchHeader !== null && !UUID.test(batchHeader))
    return invalid("X-Upload-Batch", "Send a valid upload batch id.");
  // A document is copied: the record keeps this version whatever happens to the document later.
  const source = hasDocument ? await deps.readDocument(documentId) : (file as File);
  const upload = {
    name: source.name,
    size: source.size,
    // What a browser sends for a file whose type it does not know; the extension decides then.
    type:
      source instanceof File
        ? source.type.replace(/^application\/octet-stream$/, "")
        : source.mediaType,
    stream: () => (source instanceof File ? source.stream() : source.body),
  };
  if (upload.size > maxBytes) return error(413, "LIMIT_EXCEEDED", "The file is too large.");
  const key = batchHeader
    ? { organizationId: deps.ctx.orgId, userId: deps.ctx.userId, batchId: batchHeader, kind }
    : null;
  try {
    if (key) deps.batches.reserve(key, upload.size);
  } catch (failure) {
    if (failure instanceof FilePolicyError) return policyResponse(failure);
    throw failure;
  }
  try {
    const { id, size } = await attachFile({ ...deps, records }, params, upload, maxBytes, audit);
    return ok(201, {
      data: [
        { code: "SUCCESS", details: { id, File_Name: upload.name, Size: size, $type: "file" } },
      ],
    });
  } catch (failure) {
    if (key) deps.batches.release(key, upload.size);
    if (failure instanceof FilePolicyError) return policyResponse(failure);
    throw failure;
  }
}

/** Stores one file and lists it on its record; nothing stays behind when it fails. */
export async function attachFile(
  deps: Pick<AttachmentDeps, "ctx" | "records" | "lifecycle" | "blobs">,
  params: AttachmentParams,
  file: { name: string; size: number; type: string; stream: () => ReadableStream },
  maxBytes: number,
  audit?: { options: RecordWriteOptions; owner?: string | undefined },
): Promise<{ id: string; size: number }> {
  const input = {
    File_Name: file.name,
    Size: String(file.size),
    Parent_Id: { module: params.module, id: params.recordId },
    $type: "file",
    ...(audit?.owner === undefined ? {} : { Owner: audit.owner }),
  };
  const { id } = audit
    ? await deps.records.create("Attachments", input, audit.options)
    : await deps.records.create("Attachments", input);
  const blobKey = { orgId: deps.ctx.orgId, attachmentId: id };
  try {
    const result = await deps.blobs.stage(
      blobKey,
      file.stream() as ReadableStream<Uint8Array>,
      { maxBytes },
      { fileName: file.name, mediaType: file.type || undefined },
    );
    await requireParent(deps, params);
    await deps.blobs.publish(blobKey);
    await deps.lifecycle.publish(id, {
      storageKey: id,
      checksum: result.sha256,
      mediaType: result.mediaType,
    });
    return { id, size: result.size };
  } catch (failure) {
    await deps.blobs.delete(blobKey).catch(() => undefined);
    await deps.records.delete("Attachments", [id]).catch(() => undefined);
    await deps.lifecycle.acknowledgeCleanup(id);
    throw failure;
  }
}

async function download(deps: AttachmentDeps, params: AttachmentParams): Promise<Response> {
  await requireParent(deps, params);
  const record = await requireAttachment(deps, params);
  if (record.fields.$type !== "file")
    return error(409, "INVALID_DATA", "Link attachments cannot be downloaded.");
  if (!deps.lifecycle.isReady(record.id)) throw new NotFoundError();
  if (deps.maxFileBytes !== undefined && Number(record.fields.Size) > deps.maxFileBytes)
    return error(413, "LIMIT_EXCEEDED", "The file is too large.");
  let body: ReadableStream<Uint8Array>;
  try {
    body = await deps.blobs.read({ orgId: deps.ctx.orgId, attachmentId: record.id });
  } catch (failure) {
    if (failure instanceof BlobNotFoundError) throw new NotFoundError();
    throw failure;
  }
  const fileName = String(record.fields.File_Name ?? "");
  let mediaType = deps.lifecycle.mediaType(record.id) ?? "application/octet-stream";
  if (!deps.lifecycle.mediaType(record.id)) {
    try {
      mediaType = resolveAllowedType({ fileName }).mediaType;
    } catch {
      // Unknown extension: keep the generic type; nosniff and attachment still apply.
    }
  }
  return new Response(body, {
    status: 200,
    headers: {
      ...ATTACHMENT_DOWNLOAD_HEADERS,
      "Content-Type": mediaType,
      "Content-Disposition": contentDispositionAttachment(fileName),
      "Content-Length": String(record.fields.Size),
    },
  });
}

async function remove(deps: AttachmentDeps, params: AttachmentParams): Promise<Response> {
  await requireParent(deps, params);
  const record = await requireAttachment(deps, params);
  await deps.records.delete("Attachments", [record.id]);
  if (
    record.fields.$type === "file" &&
    deps.lifecycle.cleanupIntents().some((intent) => intent.attachmentId === record.id)
  ) {
    try {
      await deps.blobs.delete({ orgId: deps.ctx.orgId, attachmentId: record.id });
      await deps.lifecycle.acknowledgeCleanup(record.id);
    } catch {
      // The cleanup intent stays; a later sweep retries it.
    }
  }
  return ok(200, { data: [{ code: "SUCCESS" }] });
}

/** Dispatches one attachment request; `AppError`s become the shared wire error body. */
export async function handleAttachmentRequest(
  deps: AttachmentDeps,
  params: AttachmentParams,
  request: Request,
): Promise<Response> {
  try {
    const method = request.method.toUpperCase();
    if (params.attachmentId === undefined) {
      if (method === "GET") {
        await requireParent(deps, params);
        return await list(deps, params, new URL(request.url));
      }
      if (method === "POST") return await upload(deps, params, request);
    } else {
      if (method === "GET") return await download(deps, params);
      if (method === "DELETE") return await remove(deps, params);
    }
    return error(405, "INVALID_DATA", "Method not allowed.");
  } catch (failure) {
    if (
      failure instanceof ValidationError ||
      failure instanceof NotFoundError ||
      failure instanceof ForbiddenError
    ) {
      const encoded = encodeError(failure, await deps.errorLocalizer?.());
      return Response.json(encoded.body, { status: encoded.status, headers: NO_STORE });
    }
    throw failure;
  }
}
