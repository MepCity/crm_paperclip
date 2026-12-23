import { isAppError, type ValidationError } from "@crm/core/errors";
import { apiFetch } from "@/lib/api/client/fetch";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER } from "@/modules/functions/shared";

/** Codes the forms have sentences for; anything else is a sentence of the server. */
const CODES = new Set(["required", "taken", "invalid", "too_long"]);

/** Sends a form with a file; what the server refuses comes back as data. */
export async function sendUpload<T>(
  orgSlug: string,
  path: string,
  data: object,
  file: File | null,
): Promise<Result<T>> {
  const form = new FormData();
  form.set("data", JSON.stringify(data));
  if (file) form.set("file", file);
  try {
    return { ok: true, value: (await apiFetch(orgSlug, path, { method: "POST", form })) as T };
  } catch (error) {
    if (!isAppError(error)) return NO_ANSWER;
    const { fieldErrors = {} } = error as ValidationError;
    const coded = Object.values(fieldErrors).flat();
    return {
      ok: false,
      message: error.message,
      fields: coded.length && coded.every((code) => CODES.has(code)) ? fieldErrors : {},
    };
  }
}
