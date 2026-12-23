import { readBoundedBody } from "@crm/core";
import { AppError, errorText } from "@crm/core/errors";
import { MAX_TRANSLATION_BYTES } from "@crm/core/translations";
import type { RoutePermission } from "@/lib/access/route-permission";
import { readUpload } from "@/server/upload";

/** The profile gate; the service itself then asks for the administrator profile. */
export const TRANSLATIONS_PERMISSION: RoutePermission = { admin: "moduleCustomization" };

/** A small JSON object; the service checks the values. */
export async function readBody(request: Request): Promise<Record<string, unknown>> {
  const text = await readBoundedBody(request, 10_000);
  try {
    const body: unknown = JSON.parse(text ?? "");
    if (body && typeof body === "object") return body as Record<string, unknown>;
  } catch {}
  return {};
}

export async function readFile(request: Request): Promise<{ fileName: string; bytes: Uint8Array }> {
  const { body, fileName, size } = readUpload(request);
  const tooLarge = () =>
    new AppError("file_too_large", errorText("translationFileSize", "The file is too large."));
  if (size !== undefined && size > MAX_TRANSLATION_BYTES) throw tooLarge();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > MAX_TRANSLATION_BYTES) throw tooLarge();
    chunks.push(chunk);
  }
  return { fileName, bytes: new Uint8Array(Buffer.concat(chunks)) };
}
