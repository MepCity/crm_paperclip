import {
  AppError,
  ConflictError,
  type ErrorCode,
  type FieldErrors,
  ForbiddenError,
  isAppError,
  NotFoundError,
  RecordChangedError,
  RecordDeletedError,
  RecordLockedError,
  RecordLockedForApprovalError,
  SchemaStaleError,
  UnauthenticatedError,
  ValidationError,
} from "@crm/core/errors";
import { isJsonObject } from "@crm/core/records";
import { BUSY_RETRY_SECONDS, busyError, waitedForConnection } from "@crm/core/records/heavy-reads";

const STATUS_BY_CODE = {
  schema_stale: 409,
  validation: 400,
  unauthenticated: 401,
  forbidden: 403,
  permission_denied: 403,
  field_forbidden: 403,
  not_found: 404,
  conflict: 400,
  records_changed: 409,
  record_changed: 409,
  already_modified: 412,
  record_locked: 400,
  record_locked_for_approval: 409,
  file_too_large: 400,
  too_many_columns: 400,
  too_many_rows: 400,
  malformed_csv: 400,
  malformed_xlsx: 400,
  old_spreadsheet: 400,
  unpacked_too_large: 400,
  sheet_not_found: 400,
  malformed_vcf: 400,
  unsupported_file: 400,
  empty_file: 400,
  no_header: 400,
  duplicate_header: 400,
  bad_encoding: 400,
  upload_expired: 400,
  database_unavailable: 503,
  busy: 503,
  import_unconfirmed: 503,
  duplicate_parent: 400,
  mapping_duplicate_field: 400,
  mapping_missing_required: 400,
  mapping_system_field: 400,
  match_field_required: 400,
  invalid_match_field: 400,
  export_too_large: 400,
  field_not_allowed: 400,
  not_undoable: 400,
  undo_unconfirmed: 409,
  mail_not_connected: 409,
  sender_choice_disabled: 403,
  default_sender_unavailable: 409,
  mail_sending_closed: 409,
  recipient_not_allowed: 409,
  mail_sending_changed: 409,
  mail_not_permitted: 403,
  mail_not_sent: 409,
  mail_delivery_unknown: 409,
  address_not_allowed: 403,
  second_factor_required: 403,
  password_change_required: 403,
} as const satisfies Record<ErrorCode, number>;

/** Wire-only code. It is not a member of `ErrorCode`. */
export const INTERNAL_ERROR_CODE = "INTERNAL_ERROR" as const;

export const INTERNAL_ERROR_MESSAGE = "Something went wrong.";

export const UNEXPECTED_API_MESSAGE = "The response could not be read.";

const BODY_KEYS = ["code", "details", "message", "status"] as const;

const WIRE_CODES = {
  schema_stale: "SCHEMA_REVISION_MISMATCH",
  unauthenticated: "AUTHENTICATION_FAILURE",
  forbidden: "NO_PERMISSION",
  permission_denied: "permission_denied",
  field_forbidden: "field_forbidden",
  not_found: "not_found",
  conflict: "DUPLICATE_DATA",
  records_changed: "records_changed",
  record_changed: "record_changed",
  already_modified: "ALREADY_MODIFIED",
  record_locked: "RECORD_LOCKED",
  record_locked_for_approval: "record_locked_for_approval",
  validation: "INVALID_DATA",
  file_too_large: "file_too_large",
  too_many_columns: "too_many_columns",
  too_many_rows: "too_many_rows",
  malformed_csv: "malformed_csv",
  malformed_xlsx: "malformed_xlsx",
  old_spreadsheet: "old_spreadsheet",
  unpacked_too_large: "unpacked_too_large",
  sheet_not_found: "sheet_not_found",
  malformed_vcf: "malformed_vcf",
  unsupported_file: "unsupported_file",
  empty_file: "empty_file",
  no_header: "no_header",
  duplicate_header: "duplicate_header",
  bad_encoding: "bad_encoding",
  upload_expired: "upload_expired",
  database_unavailable: "database_unavailable",
  busy: "busy",
  import_unconfirmed: "import_unconfirmed",
  duplicate_parent: "duplicate_parent",
  mapping_duplicate_field: "mapping_duplicate_field",
  mapping_missing_required: "mapping_missing_required",
  mapping_system_field: "mapping_system_field",
  match_field_required: "match_field_required",
  invalid_match_field: "invalid_match_field",
  export_too_large: "export_too_large",
  field_not_allowed: "field_not_allowed",
  not_undoable: "not_undoable",
  undo_unconfirmed: "undo_unconfirmed",
  mail_not_connected: "mail_not_connected",
  sender_choice_disabled: "sender_choice_disabled",
  default_sender_unavailable: "default_sender_unavailable",
  mail_sending_closed: "mail_sending_closed",
  recipient_not_allowed: "recipient_not_allowed",
  mail_sending_changed: "mail_sending_changed",
  mail_not_permitted: "mail_not_permitted",
  mail_not_sent: "mail_not_sent",
  mail_delivery_unknown: "mail_delivery_unknown",
  address_not_allowed: "address_not_allowed",
  second_factor_required: "second_factor_required",
  password_change_required: "password_change_required",
} as const;
export type WireErrorCode =
  | (typeof WIRE_CODES)[ErrorCode]
  | "MANDATORY_NOT_FOUND"
  | "LIMIT_EXCEEDED"
  | typeof INTERNAL_ERROR_CODE;

export type WireErrorBody = {
  code: WireErrorCode;
  /** `restorable` is present only for a record in the Recycle Bin the reader could see. */
  details: {
    fields?: FieldErrors;
    field?: string;
    revision?: string;
    restorable?: boolean;
    current?: RecordChangedError["current"];
    modifiedBy?: string;
    modifiedTime?: string;
  };
  message: string;
  status: "error";
};

/**
 * A response this codec cannot restore as an `AppError`.
 * The message is fixed; text from the body is never copied.
 */
export class UnexpectedApiError extends Error {
  override name = "UnexpectedApiError";
  readonly status: number;

  constructor(status: number) {
    super(UNEXPECTED_API_MESSAGE);
    this.status = status;
  }
}

/** Client refresh handling preserves the core stale-schema error contract. */
export class SchemaRevisionMismatchError extends SchemaStaleError {
  override name = "SchemaRevisionMismatchError";
  constructor(revision: string) {
    super(revision);
    this.message =
      "The module fields have changed. Refresh the form before saving. Your draft has been kept.";
  }
}

type ParsedBody = {
  code: string;
  details: Record<string, unknown>;
  message: string;
  status: "error";
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function copyFieldErrors(fieldErrors: FieldErrors): FieldErrors {
  const copy = Object.create(null) as FieldErrors;
  for (const [field, messages] of Object.entries(fieldErrors)) {
    copy[field] = [...messages];
  }
  return copy;
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((message) => typeof message === "string");
}

function readFieldErrors(details: Record<string, unknown>): FieldErrors | null {
  if (!isPlainObject(details.fields)) return null;
  const fieldErrors = Object.create(null) as FieldErrors;
  for (const [field, messages] of Object.entries(details.fields)) {
    if (field === "__proto__" || field === "constructor" || field === "prototype") return null;
    if (!isStringList(messages)) return null;
    fieldErrors[field] = [...messages];
  }
  return fieldErrors;
}

function coerceBody(body: unknown): unknown {
  if (typeof body !== "string") return body;
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function parseBody(body: unknown): ParsedBody | null {
  const value = coerceBody(body);
  if (!isPlainObject(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== BODY_KEYS.length || BODY_KEYS.some((key) => !Object.hasOwn(value, key))) {
    return null;
  }
  if (typeof value.code !== "string" || typeof value.message !== "string") return null;
  if (value.status !== "error") return null;
  if (!isPlainObject(value.details)) return null;
  return {
    code: value.code,
    details: value.details,
    message: value.message,
    status: value.status,
  };
}

function appCode(code: string): ErrorCode | undefined {
  if (code === "MANDATORY_NOT_FOUND" || code === "LIMIT_EXCEEDED") return "validation";
  return (Object.keys(WIRE_CODES) as ErrorCode[]).find((key) => WIRE_CODES[key] === code);
}

function restore(parsed: ParsedBody, status: number): AppError | UnexpectedApiError {
  switch (appCode(parsed.code)) {
    case "schema_stale":
      return typeof parsed.details.revision === "string" &&
        /^[A-Za-z0-9._:-]{1,64}$/.test(parsed.details.revision)
        ? new SchemaStaleError(parsed.details.revision)
        : new UnexpectedApiError(status);
    case "unauthenticated":
      return new UnauthenticatedError(parsed.message);
    case "forbidden":
      return new ForbiddenError(parsed.message);
    case "permission_denied":
      return new ForbiddenError(parsed.message, "permission_denied");
    case "field_forbidden":
      return new ForbiddenError(parsed.message, "field_forbidden");
    case "not_found":
      return typeof parsed.details.restorable === "boolean"
        ? new RecordDeletedError(parsed.details.restorable, parsed.message)
        : new NotFoundError(parsed.message);
    case "conflict":
      return new ConflictError(
        parsed.message,
        typeof parsed.details.field === "string" ? parsed.details.field : undefined,
      );
    case "record_changed": {
      const { current, modifiedBy, modifiedTime } = parsed.details;
      if (
        !isJsonObject(current) ||
        !Object.keys(current).length ||
        (modifiedBy !== undefined && typeof modifiedBy !== "string") ||
        (modifiedTime !== undefined && typeof modifiedTime !== "string")
      )
        return new UnexpectedApiError(status);
      return new RecordChangedError(current, modifiedBy, modifiedTime, parsed.message);
    }
    case "record_locked":
      return new RecordLockedError(parsed.message);
    case "record_locked_for_approval":
      return new RecordLockedForApprovalError(parsed.message);
    case "validation": {
      const fieldErrors = readFieldErrors(parsed.details);
      if (!fieldErrors) return new UnexpectedApiError(status);
      return new ValidationError(
        fieldErrors,
        parsed.message,
        parsed.code === "MANDATORY_NOT_FOUND"
          ? "mandatory"
          : parsed.code === "LIMIT_EXCEEDED"
            ? "limit"
            : "invalid",
        typeof parsed.details.field === "string" && Object.hasOwn(fieldErrors, parsed.details.field)
          ? parsed.details.field
          : undefined,
      );
    }
    default: {
      // Transfer (CSV) failures carry their code so the UI can explain them.
      const code = appCode(parsed.code);
      return code ? new AppError(code, parsed.message) : new UnexpectedApiError(status);
    }
  }
}

/** Tells whoever was turned away for want of capacity when to ask again. */
export const retryHeaders = ({ code }: WireErrorBody): Record<string, string> =>
  code === "busy" ? { "Retry-After": String(BUSY_RETRY_SECONDS) } : {};

/** Writes an error as the four-key body. Non-`AppError` values become a fixed 500. */
/** Renders keyed server messages in the user's language; the default keeps the English text. */
export type ErrorLocalizer = {
  message(error: AppError): string;
  fields(error: ValidationError): FieldErrors;
  internal: string;
};

const ENGLISH: ErrorLocalizer = {
  message: (error) => error.message,
  fields: (error) => error.fieldErrors,
  internal: INTERNAL_ERROR_MESSAGE,
};

export function encodeError(
  thrown: unknown,
  localize: ErrorLocalizer = ENGLISH,
): { status: number; body: WireErrorBody } {
  const error = !isAppError(thrown) && waitedForConnection(thrown) ? busyError() : thrown;
  if (isAppError(error)) {
    const status = STATUS_BY_CODE[error.code];
    const details =
      error.code === "schema_stale"
        ? { revision: (error as SchemaStaleError).revision }
        : error.code === "validation"
          ? {
              fields: copyFieldErrors(localize.fields(error as ValidationError)),
              ...((error as ValidationError).duplicateField === undefined
                ? {}
                : { field: (error as ValidationError).duplicateField }),
            }
          : error instanceof RecordChangedError
            ? {
                current: error.current,
                ...(error.modifiedBy === undefined ? {} : { modifiedBy: error.modifiedBy }),
                ...(error.modifiedTime === undefined ? {} : { modifiedTime: error.modifiedTime }),
              }
            : error instanceof RecordDeletedError
              ? { restorable: error.restorable }
              : error.code === "conflict" && (error as ConflictError).field !== undefined
                ? { field: (error as ConflictError).field }
                : {};
    return {
      status,
      body: {
        code:
          error.code === "validation"
            ? (error as ValidationError).reason === "mandatory"
              ? "MANDATORY_NOT_FOUND"
              : (error as ValidationError).reason === "limit"
                ? "LIMIT_EXCEEDED"
                : "INVALID_DATA"
            : WIRE_CODES[error.code],
        details,
        message: localize.message(error),
        status: "error",
      },
    };
  }
  return {
    status: 500,
    body: {
      code: INTERNAL_ERROR_CODE,
      details: {},
      message: localize.internal,
      status: "error",
    },
  };
}

/**
 * Restores an `AppError` only for a four-key body whose `code` is a known
 * application code and whose HTTP status matches that code; body status is "error".
 */
export function decodeError(status: number, body: unknown): AppError | UnexpectedApiError {
  const parsed = parseBody(body);
  if (
    status === 409 &&
    parsed?.code === "SCHEMA_REVISION_MISMATCH" &&
    typeof parsed.details.revision === "string" &&
    /^[A-Za-z0-9._:-]{1,64}$/.test(parsed.details.revision)
  ) {
    return new SchemaRevisionMismatchError(parsed.details.revision);
  }
  const code = parsed ? appCode(parsed.code) : undefined;
  if (!parsed || !code || status !== STATUS_BY_CODE[code]) return new UnexpectedApiError(status);
  return restore(parsed, status);
}
