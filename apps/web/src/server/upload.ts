import { FilePolicyError } from "@crm/core/attachments";
import { ValidationError } from "@crm/core/errors";

export interface StreamedUpload {
  body: ReadableStream<Uint8Array>;
  fileName: string;
  mediaType?: string;
  size?: number;
}

/** One file as the raw request body; its name is percent-encoded in `X-File-Name`. */
export function readUpload(request: Request): StreamedUpload {
  let fileName: string;
  try {
    fileName = decodeURIComponent(request.headers.get("X-File-Name") ?? "");
  } catch {
    fileName = "";
  }
  if (!fileName) throw new ValidationError({ file: ["Send the file name."] });
  if (!request.body) throw new ValidationError({ file: ["The file is empty."] });
  const length = request.headers.get("Content-Length");
  return {
    body: request.body,
    fileName,
    // Browsers send this generic type for a file they do not know; the extension decides then.
    mediaType: request.headers.get("Content-Type")?.replace(/^application\/octet-stream\b.*/i, ""),
    size: length !== null && /^\d+$/.test(length) ? Number(length) : undefined,
  };
}

const POLICY_MESSAGES = {
  type_not_allowed: "This file type is not allowed.",
  malformed: "The file is empty, damaged, or its content does not match its type.",
} as const;

/** Turns a refused file into an answer the person can act on. */
export async function acceptUpload<T>(maxBytes: number, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof FilePolicyError)) throw error;
    const message =
      error.code === "too_large"
        ? `The file is larger than ${Math.floor(maxBytes / 1_000_000)} MB.`
        : POLICY_MESSAGES[error.code];
    throw new ValidationError(
      { file: [message] },
      message,
      error.code === "too_large" ? "limit" : "invalid",
    );
  }
}
