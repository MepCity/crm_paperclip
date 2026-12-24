import { type AppError, isAppError, ValidationError } from "@crm/core/errors";
import { busyError, waitedForConnection } from "@crm/core/records/heavy-reads";
import type { ErrorLocalizer } from "./api/wire/errors";

export type ActionState =
  | { status: "idle" }
  | { status: "success"; message?: string }
  | { status: "error"; message: string; fieldErrors?: Record<string, string[]> };

export const initialActionState: ActionState = { status: "idle" };

/**
 * Lets several actions on one screen share a single message slot: pass the new
 * message, or `null` to clear it when the next action starts.
 */
export type ReportError = (message: string | null) => void;

/** `localize` renders keyed server messages in the user's language; English when absent. */
export function toActionState(
  thrown: unknown,
  localize?: Pick<ErrorLocalizer, "message" | "fields">,
): ActionState {
  const error = waitedForConnection(thrown) ? busyError() : thrown;
  if (isAppError(error)) {
    if (error instanceof ValidationError) {
      return {
        status: "error",
        message: localize ? localize.message(error) : error.message,
        // Localized errors have no prototype, and a server action only returns plain objects.
        fieldErrors: { ...(localize ? localize.fields(error) : error.fieldErrors) },
      };
    }
    return {
      status: "error",
      message: localize ? localize.message(error as AppError) : (error as AppError).message,
    };
  }
  throw error;
}
