import { ATTACHMENT_DOWNLOAD_HEADERS, contentDispositionAttachment } from "@crm/core/attachments";

/** Always a download: a stored file never runs as a page of this site. */
export function fileResponse(file: {
  name: string;
  size: number;
  mediaType: string;
  body: ReadableStream<Uint8Array>;
}): Response {
  return new Response(file.body, {
    headers: {
      ...ATTACHMENT_DOWNLOAD_HEADERS,
      "Content-Type": file.mediaType,
      "Content-Disposition": contentDispositionAttachment(file.name),
      "Content-Length": String(file.size),
    },
  });
}
