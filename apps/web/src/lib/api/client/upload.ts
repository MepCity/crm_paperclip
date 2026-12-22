import { decodeError, UnexpectedApiError } from "@/lib/api/wire/errors";
import { CRM_ORG_HEADER } from "./fetch";

/**
 * Sends one file as the raw request body and reports progress, which `fetch` cannot. Errors are
 * the same application errors `apiFetch` throws; an abort rejects with an `AbortError`.
 */
export function uploadFile(
  orgSlug: string,
  path: string,
  file: File,
  options: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const { signal, onProgress } = options;
    const aborted = () => reject(new DOMException("The upload was cancelled.", "AbortError"));
    if (signal?.aborted) return aborted();
    const request = new XMLHttpRequest();
    request.open("POST", path);
    request.setRequestHeader(CRM_ORG_HEADER, orgSlug);
    request.setRequestHeader("X-File-Name", encodeURIComponent(file.name));
    request.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress?.(event.loaded / event.total);
    };
    request.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(request.responseText);
      } catch {
        body = null;
      }
      if (request.status >= 200 && request.status < 300) resolve(body);
      else reject(decodeError(request.status, body));
    };
    request.onerror = () => reject(new UnexpectedApiError(0));
    request.onabort = aborted;
    signal?.addEventListener("abort", () => request.abort(), { once: true });
    request.send(file);
  });
}
