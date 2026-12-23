import { filledText, type UploadedFile } from "@crm/core/client-code";
import { AppError, ValidationError } from "@crm/core/errors";
import { readBounded } from "@/lib/api/wire/transfer";

const MULTIPART_OVERHEAD = 64 * 1024;

/**
 * What an upload answers. The forms have a sentence for every code of a field, such as a name that
 * is taken; the wire would make one general sentence of them all, so the codes go back as data.
 */
export async function uploadAnswer<T extends object>(
  work: () => Promise<T>,
): Promise<T | { refused: Record<string, string[]> }> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ValidationError && error.messageKey === "checkFields")
      return { refused: error.fieldErrors };
    throw error;
  }
}

/** A form with one JSON part `data` and at most one `file`; nothing over the limit is read. */
export async function readCodeUpload(
  request: Request,
  maxBytes: number,
): Promise<{ data: Record<string, unknown>; file?: UploadedFile }> {
  const type = request.headers.get("Content-Type") ?? "";
  if (!type.toLowerCase().startsWith("multipart/form-data"))
    throw new ValidationError({ file: ["invalid"] });
  const bytes = await readBounded(request, maxBytes + MULTIPART_OVERHEAD).catch((error) => {
    if (!(error instanceof AppError)) throw error;
    const message = filledText("staticResourceSize", "The file may have at most {max} MB.", {
      max: maxBytes / 1024 ** 2,
    });
    throw new ValidationError({ file: [message] }, message);
  });
  try {
    const form = await new Request(request.url, {
      method: "POST",
      headers: { "Content-Type": type },
      body: new Blob([bytes]),
    }).formData();
    const data: unknown = JSON.parse(String(form.get("data")));
    if (typeof data !== "object" || data === null) throw new Error("No data");
    const file = form.get("file");
    return {
      data: data as Record<string, unknown>,
      ...(file instanceof File
        ? { file: { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } }
        : {}),
    };
  } catch {
    throw new ValidationError({ file: ["invalid"] });
  }
}
