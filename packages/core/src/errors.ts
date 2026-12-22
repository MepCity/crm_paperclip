import type { z } from "zod";

export type ErrorCode =
  | "unauthenticated"
  | "forbidden"
  | "permission_denied"
  | "field_forbidden"
  | "not_found"
  | "schema_stale"
  | "conflict"
  | "records_changed"
  | "validation"
  | "record_locked"
  | "record_locked_for_approval"
  | "file_too_large"
  | "too_many_columns"
  | "too_many_rows"
  | "malformed_csv"
  | "empty_file"
  | "no_header"
  | "duplicate_header"
  | "bad_encoding"
  | "upload_expired"
  | "mapping_duplicate_field"
  | "mapping_missing_required"
  | "mapping_system_field"
  | "match_field_required"
  | "invalid_match_field"
  | "export_too_large"
  | "field_not_allowed"
  | "not_undoable"
  | "mail_not_connected";

/** Reasons a definition or a view is refused, in a form the client can say in the user's language. */
export const REFUSAL_CODES = [
  "invalid_change",
  "field_name_taken",
  "option_repeated",
  "options_missing",
  "lookup_target",
  "unique_unsupported",
  "default_misfit",
  "required_unplaced",
  "protected",
  "stored_too_long",
  "stored_repeated",
  "option_in_use",
  "used_by_views",
  "used_elsewhere",
  "mapping_misfit",
  "view_name_missing",
  "view_name_too_long",
  "view_name_taken",
  "view_columns_missing",
  "view_columns_unknown",
  "view_columns_repeated",
  "view_criteria_limit",
  "view_sort_unknown",
  "view_sharing_missing",
] as const;
export type RefusalCode = (typeof REFUSAL_CODES)[number];
export interface Refusal {
  code: RefusalCode;
  values?: Record<string, string>;
}

/** Messages per input field, keyed by the field's name in the service input. */
export type FieldErrors = Record<string, string[]>;

// A registered symbol, so the check also holds when a bundler loads this module twice.
const APP_ERROR = Symbol.for("crm.AppError");

/**
 * An expected failure. Its message is written for the user and is safe to show.
 * Callers branch on `code`; anything that is not an `AppError` is a bug or an outage.
 */
export class AppError extends Error {
  override name = "AppError";
  readonly code: ErrorCode;
  readonly [APP_ERROR] = true;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export class UnauthenticatedError extends AppError {
  override name = "UnauthenticatedError";

  constructor(message = "Sign in to continue.") {
    super("unauthenticated", message);
  }
}

export class ForbiddenError extends AppError {
  override name = "ForbiddenError";

  /** `permission_denied`: profile lacks the action; `field_forbidden`: hidden/read-only field. */
  constructor(
    message = "You do not have permission to do this.",
    code: "forbidden" | "permission_denied" | "field_forbidden" = "forbidden",
  ) {
    super(code, message);
  }
}

export class NotFoundError extends AppError {
  override name = "NotFoundError";

  constructor(message = "Not found.") {
    super("not_found", message);
  }
}

export class ConflictError extends AppError {
  override name = "ConflictError";

  constructor(message: string) {
    super("conflict", message);
  }
}

/**
 * Another server process wrote this organization's records first. Nothing was stored; the same
 * request can succeed when repeated. Not a {@link ConflictError}: no value is a duplicate.
 */
export class RecordsChangedError extends AppError {
  override name = "RecordsChangedError";

  constructor(message = "The data changed in the meantime. Try again.") {
    super("records_changed", message);
  }
}

export class RecordLockedError extends AppError {
  override name = "RecordLockedError";

  constructor(message = "Cannot update record that is not approved yet") {
    super("record_locked", message);
  }
}

export class RecordLockedForApprovalError extends AppError {
  override name = "RecordLockedForApprovalError";

  constructor(message = "This record is locked while an approval is pending.") {
    super("record_locked_for_approval", message);
  }
}

export class ValidationError extends AppError {
  override name = "ValidationError";
  readonly fieldErrors: FieldErrors;
  readonly reason: "invalid" | "mandatory" | "limit";

  constructor(
    fieldErrors: FieldErrors,
    message = "Check the highlighted fields.",
    reason: "invalid" | "mandatory" | "limit" = "invalid",
    /** The same reasons as codes, where the client translates them. */
    readonly refusals: readonly Refusal[] = [],
  ) {
    super("validation", message);
    this.fieldErrors = fieldErrors;
    this.reason = reason;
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
    super("schema_stale", "The schema changed. Refresh metadata before retrying.");
  }
}
