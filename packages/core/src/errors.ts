import type { z } from "zod";
import type { RecordInput } from "./records/contract";

export type ErrorCode =
  | "unauthenticated"
  | "forbidden"
  | "permission_denied"
  | "field_forbidden"
  | "not_found"
  | "schema_stale"
  | "conflict"
  | "records_changed"
  | "record_changed"
  | "already_modified"
  | "validation"
  | "record_locked"
  | "record_locked_for_approval"
  | "file_too_large"
  | "too_many_columns"
  | "too_many_rows"
  | "malformed_csv"
  | "malformed_xlsx"
  | "old_spreadsheet"
  | "unpacked_too_large"
  | "sheet_not_found"
  | "malformed_vcf"
  | "unsupported_file"
  | "empty_file"
  | "no_header"
  | "duplicate_header"
  | "bad_encoding"
  | "upload_expired"
  | "database_unavailable"
  | "busy"
  | "import_unconfirmed"
  | "duplicate_parent"
  | "mapping_duplicate_field"
  | "mapping_missing_required"
  | "mapping_system_field"
  | "match_field_required"
  | "invalid_match_field"
  | "export_too_large"
  | "field_not_allowed"
  | "not_undoable"
  | "undo_unconfirmed"
  | "mail_not_connected"
  | "sender_choice_disabled"
  | "default_sender_unavailable"
  | "mail_sending_closed"
  | "recipient_not_allowed"
  | "mail_sending_changed"
  | "mail_not_permitted"
  | "mail_not_sent"
  | "mail_delivery_unknown"
  | EntryRefusal;

/** Why a signed-in member is not let into an organization by its security policies. */
export type EntryRefusal =
  | "address_not_allowed"
  | "second_factor_required"
  | "password_change_required";

/** Messages per input field, keyed by the field's name in the service input. */
export type FieldErrors = Record<string, string[]>;

/**
 * A server message with a stable key. `text` is the English wording; the web layer renders
 * `key` in the user's interface language (messages `serverErrors.messages.<key>`).
 */
export type ErrorText = {
  readonly key: string;
  readonly text: string;
  readonly values?: Readonly<Record<string, string | number>>;
};

export function errorText(
  key: string,
  text: string,
  values?: Record<string, string | number>,
): ErrorText {
  return values ? { key, text, values } : { key, text };
}

export const numberTooLarge = () =>
  errorText("numberTooLarge", "This number is too large to store accurately.");

/** Field messages as accepted by `ValidationError`: plain English or keyed. */
export type FieldErrorInput = Record<string, (string | ErrorText)[]>;

// A registered symbol, so the check also holds when a bundler loads this module twice.
const APP_ERROR = Symbol.for("crm.AppError");

/**
 * An expected failure. Its message is written for the user and is safe to show.
 * Callers branch on `code`; anything that is not an `AppError` is a bug or an outage.
 */
export class AppError extends Error {
  override name = "AppError";
  readonly code: ErrorCode;
  /** Key of the message in the server error catalog; absent for unkeyed English messages. */
  readonly messageKey?: string;
  readonly messageValues?: Readonly<Record<string, string | number>>;
  readonly [APP_ERROR] = true;

  constructor(code: ErrorCode, message: string | ErrorText) {
    super(typeof message === "string" ? message : message.text);
    this.code = code;
    if (typeof message !== "string") {
      this.messageKey = message.key;
      if (message.values) this.messageValues = message.values;
    }
  }
}

export class UnauthenticatedError extends AppError {
  override name = "UnauthenticatedError";

  constructor(message: string | ErrorText = errorText("unauthenticated", "Sign in to continue.")) {
    super("unauthenticated", message);
  }
}

export class ForbiddenError extends AppError {
  override name = "ForbiddenError";

  /** `permission_denied`: profile lacks the action; `field_forbidden`: hidden/read-only field. */
  constructor(
    message: string | ErrorText = errorText("forbidden", "You do not have permission to do this."),
    code: "forbidden" | "permission_denied" | "field_forbidden" = "forbidden",
  ) {
    super(code, message);
  }
}

const ENTRY_REFUSALS: Record<EntryRefusal, ErrorText> = {
  address_not_allowed: errorText(
    "addressNotAllowed",
    "This organization cannot be opened from your present address.",
  ),
  second_factor_required: errorText(
    "secondFactorRequired",
    "This organization asks for two-step sign-in. Set it up in your account security.",
  ),
  password_change_required: errorText(
    "passwordChangeRequired",
    "Your password has to be changed before you go on.",
  ),
};

export class EntryRefusedError extends AppError {
  override name = "EntryRefusedError";
  declare readonly code: EntryRefusal;

  constructor(code: EntryRefusal) {
    super(code, ENTRY_REFUSALS[code]);
  }
}

export const isEntryRefusal = (error: unknown): error is AppError & { code: EntryRefusal } =>
  isAppError(error) && error.code in ENTRY_REFUSALS;

export class NotFoundError extends AppError {
  override name = "NotFoundError";

  constructor(message: string | ErrorText = errorText("notFound", "Not found.")) {
    super("not_found", message);
  }
}

/**
 * A record in the Recycle Bin, told only to a reader who could see it before: to anyone else it
 * is a plain `NotFoundError`, so that its existence does not leak.
 */
export class RecordDeletedError extends NotFoundError {
  override name = "RecordDeletedError";

  constructor(
    /** Whether this reader finds the record in their Recycle Bin and may restore it. */
    readonly restorable: boolean,
    message: string | ErrorText = errorText("recordNotFound", "Record not found."),
  ) {
    super(message);
  }
}

export class ConflictError extends AppError {
  override name = "ConflictError";

  constructor(
    message: string | ErrorText,
    /** The field whose value another record has already. */
    readonly field?: string,
  ) {
    super("conflict", message);
  }
}

/**
 * Another server process wrote this organization's records first. Nothing was stored; the same
 * request can succeed when repeated. Not a {@link ConflictError}: no value is a duplicate.
 */
export class RecordsChangedError extends AppError {
  override name = "RecordsChangedError";
  /** The storage throws it and the store catches it, and both can be of different bundles. */
  static override [Symbol.hasInstance](value: unknown): boolean {
    return isAppError(value) && value.code === "records_changed";
  }

  constructor(
    message: string | ErrorText = errorText(
      "recordsChanged",
      "The data changed in the meantime. Try again.",
    ),
  ) {
    super("records_changed", message);
  }
}

export class RecordChangedError extends AppError {
  override name = "RecordChangedError";

  constructor(
    readonly current: RecordInput,
    readonly modifiedBy?: string,
    readonly modifiedTime?: string,
    message = "This record changed while you were editing.",
  ) {
    super("record_changed", message);
  }
}

export class RecordLockedError extends AppError {
  override name = "RecordLockedError";

  constructor(
    message: string | ErrorText = errorText(
      "recordLocked",
      "Cannot update record that is not approved yet",
    ),
  ) {
    super("record_locked", message);
  }
}

export class RecordLockedForApprovalError extends AppError {
  override name = "RecordLockedForApprovalError";

  constructor(
    message: string | ErrorText = errorText(
      "recordLockedForApproval",
      "This record is locked while an approval is pending.",
    ),
  ) {
    super("record_locked_for_approval", message);
  }
}

export class ValidationError extends AppError {
  override name = "ValidationError";
  readonly fieldErrors: FieldErrors;
  /** Keyed field messages, index-aligned with `fieldErrors`; `null` marks an unkeyed message. */
  readonly fieldErrorTexts?: Record<string, (ErrorText | null)[]>;
  readonly reason: "invalid" | "mandatory" | "limit" | "rule";
  /** The unique field this validation error refers to. */
  declare readonly duplicateField?: string;

  constructor(
    fieldErrors: FieldErrorInput,
    message: string | ErrorText = errorText("checkFields", "Check the highlighted fields."),
    reason: "invalid" | "mandatory" | "limit" | "rule" = "invalid",
    duplicateField?: string,
  ) {
    super("validation", message);
    const plain: FieldErrors = {};
    const texts: Record<string, (ErrorText | null)[]> = {};
    let keyed = false;
    for (const [field, messages] of Object.entries(fieldErrors)) {
      plain[field] = messages.map((item) => (typeof item === "string" ? item : item.text));
      texts[field] = messages.map((item) => (typeof item === "string" ? null : item));
      keyed ||= messages.some((item) => typeof item !== "string");
    }
    this.fieldErrors = plain;
    if (keyed) this.fieldErrorTexts = texts;
    this.reason = reason;
    if (duplicateField !== undefined) this.duplicateField = duplicateField;
  }
}

export function isAppError(value: unknown): value is AppError {
  return typeof value === "object" && value !== null && APP_ERROR in value;
}

/**
 * Parses service input with a Zod schema. On failure throws a `ValidationError` whose
 * `fieldErrors` are keyed by top-level field name; an issue on the input as a whole
 * becomes the error message.
 */
export function parseInput<Schema extends z.ZodType>(
  schema: Schema,
  input: unknown,
): z.output<Schema> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;

  const fieldErrors: FieldErrors = {};
  let formMessage: string | undefined;
  for (const issue of result.error.issues) {
    const field = issue.path[0];
    if (field === undefined) {
      formMessage ??= issue.message;
    } else {
      const messages = fieldErrors[String(field)] ?? [];
      messages.push(issue.message);
      fieldErrors[String(field)] = messages;
    }
  }
  throw new ValidationError(fieldErrors, formMessage);
}

/** A stale schema is distinct from a duplicate record or ordinary conflict. */
export class SchemaStaleError extends AppError {
  override name = "SchemaStaleError";
  constructor(readonly revision: string) {
    super(
      "schema_stale",
      errorText("schemaStale", "The schema changed. Refresh metadata before retrying."),
    );
  }
}
