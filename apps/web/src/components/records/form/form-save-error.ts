import {
  type ConflictError,
  type FieldErrors,
  isAppError,
  type ValidationError,
} from "@crm/core/errors";
import {
  INTERNAL_ERROR_MESSAGE,
  SchemaRevisionMismatchError,
  UnexpectedApiError,
} from "@/lib/api/wire/errors";

export const FORM_SAVE_GENERIC_ERROR_MESSAGE = INTERNAL_ERROR_MESSAGE;

function fieldErrorsMap(error: unknown): FieldErrors | null {
  if (!isAppError(error)) return null;
  if (error.code === "validation") return (error as ValidationError).fieldErrors;
  if ("fieldErrors" in error) {
    const fieldErrors = (error as { fieldErrors?: unknown }).fieldErrors;
    if (fieldErrors && typeof fieldErrors === "object" && !Array.isArray(fieldErrors)) {
      return fieldErrors as FieldErrors;
    }
  }
  const duplicate = fieldConflict(error);
  return duplicate ? { [duplicate.field]: [duplicate.message] } : null;
}

export function fieldConflict(error: unknown): { field: string; message: string } | undefined {
  if (!isAppError(error)) return undefined;
  if (error.code === "validation") {
    const { duplicateField, fieldErrors } = error as ValidationError;
    if (duplicateField)
      return {
        field: duplicateField,
        message: fieldErrors[duplicateField]?.join(" ") || error.message,
      };
  }
  if (error.code === "conflict") {
    const { field, message } = error as ConflictError;
    if (field) return { field, message };
  }
}

export function fieldConflictSummary(
  conflict: ReturnType<typeof fieldConflict>,
  label: string | undefined,
  message: string,
): string | undefined {
  if (conflict) return label ? `${label}: ${message}` : conflict.message;
}

function toSingleMessageMap(fieldErrors: FieldErrors): Record<string, string> {
  return Object.fromEntries(
    Object.entries(fieldErrors).map(([name, items]) => [name, items.join(" ")]),
  );
}

export function formSaveFieldErrors(error: unknown): Record<string, string> | null {
  const fieldErrors = fieldErrorsMap(error);
  if (!fieldErrors || !Object.keys(fieldErrors).length) return null;
  return toSingleMessageMap(fieldErrors);
}

/**
 * User-visible banner text for non-field save failures; null when the caller handles the error.
 * `sessionExpired` is what a form that keeps its draft says when the session has ended.
 */
export function formSaveBannerMessage(error: unknown, sessionExpired?: string): string | null {
  if (error instanceof SchemaRevisionMismatchError) return error.message;
  if (formSaveFieldErrors(error)) return null;
  if (isAppError(error)) {
    if (error.code === "unauthenticated") return sessionExpired ?? null;
    return error.message;
  }
  if (error instanceof UnexpectedApiError) return FORM_SAVE_GENERIC_ERROR_MESSAGE;
  return FORM_SAVE_GENERIC_ERROR_MESSAGE;
}
