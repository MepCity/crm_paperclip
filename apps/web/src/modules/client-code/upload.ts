import { isAppError } from "@crm/core/errors";
import { apiFetch } from "@/lib/api/client/fetch";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER } from "@/modules/functions/shared";

/** Sends a form with a file; what the server refuses comes back as data. */
export async function sendUpload(
  orgSlug: string,
  path: string,
  data: object,
  file: File | null,
): Promise<Result<unknown>> {
  const form = new FormData();
  form.set("data", JSON.stringify(data));
  if (file) form.set("file", file);
  try {
    const value = (await apiFetch(orgSlug, path, { method: "POST", form })) as {
      refused?: Record<string, string[]>;
    };
    return value.refused
      ? { ok: false, message: null, fields: value.refused }
      : { ok: true, value };
  } catch (error) {
    return isAppError(error) ? { ok: false, message: error.message, fields: {} } : NO_ANSWER;
  }
}
