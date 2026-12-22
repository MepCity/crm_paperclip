import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@crm/core/errors";
import type { MessageKey } from "@/i18n/catalogs";

/** What to tell the person when an action on a document fails. */
export function documentErrorKey(error: unknown, action: "upload" | "other" = "other"): MessageKey {
  const name =
    error instanceof ConflictError
      ? "nameTaken"
      : error instanceof ForbiddenError
        ? "forbidden"
        : error instanceof NotFoundError
          ? "gone"
          : error instanceof ValidationError
            ? action === "upload"
              ? error.reason === "limit"
                ? "tooLarge"
                : "refused"
              : "invalid"
            : action === "upload"
              ? "uploadFailed"
              : "failed";
  return `modules.documents.errors.${name}` as MessageKey;
}
