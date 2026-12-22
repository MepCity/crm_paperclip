import { isAppError, ValidationError } from "@crm/core/errors";

/** What the server said, field reasons included; the fallback covers network failures. */
export function errorText(error: unknown, fallback: string): string {
  if (error instanceof ValidationError) {
    const reasons = [...new Set(Object.values(error.fieldErrors).flat())];
    return reasons.length ? reasons.join(" ") : error.message;
  }
  return isAppError(error) && error.message ? error.message : fallback;
}
