import { sanitizeEmailHtml } from "@crm/core/mail/email-html";
import { CRM_ORG_HEADER } from "@/lib/api/client/fetch";
import { decodeError } from "@/lib/api/wire/errors";

const STORED = /<img src="cid:([0-9a-f-]{36})"/gi;

/**
 * Images of an email are stored as `cid:<image id>`, which no browser can load, and their files
 * need the organization header. On screen each image is a local copy named by `data-image`;
 * `sanitizeEmailHtml` writes it back as `cid:`.
 */
export interface EmailImages {
  url: (imageId: string) => Promise<string>;
  /** Loads the images of an element that was filled with `screenHtml`. */
  show: (root: HTMLElement) => void;
}

/** Cleaned HTML for the page: images wait for `show`. */
export const screenHtml = (html: string): string =>
  sanitizeEmailHtml(html).replace(STORED, '<img data-image="$1"');

export function createEmailImages(read: (imageId: string) => Promise<Blob>): EmailImages {
  const urls = new Map<string, Promise<string>>();
  const url = (imageId: string) => {
    let known = urls.get(imageId);
    if (!known) {
      known = read(imageId).then((blob) => URL.createObjectURL(blob));
      urls.set(imageId, known);
      // A failed download is tried again the next time.
      known.catch(() => urls.delete(imageId));
    }
    return known;
  };
  return {
    url,
    show(root) {
      for (const image of root.querySelectorAll<HTMLImageElement>("img[data-image]:not([src])")) {
        url(image.dataset.image ?? "").then(
          (address) => {
            image.src = address;
          },
          // The alternative text stays.
          () => {},
        );
      }
    },
  };
}

/** The same message as one page of its own, with its images loaded. */
export async function framedEmail(html: string, images: EmailImages): Promise<string> {
  const clean = sanitizeEmailHtml(html);
  const ids = [...new Set([...clean.matchAll(STORED)].map((match) => match[1] ?? ""))];
  const loaded = new Map(
    await Promise.all(ids.map(async (id) => [id, await images.url(id).catch(() => "")] as const)),
  );
  const body = clean.replace(STORED, (_, id: string) => `<img src="${loaded.get(id) ?? ""}"`);
  return emailFrameDocument(body);
}

export function emailFrameDocument(body: string, remote = false): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src blob: data: ${remote ? "http: https:" : ""}; style-src 'unsafe-inline'"><style>body{margin:0;padding:16px;font:13px Verdana,Arial,sans-serif;color:#222;overflow-wrap:break-word}img{max-width:100%}</style></head><body>${body}</body></html>`;
}

export async function readFile(orgSlug: string, path: string): Promise<Blob> {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: { [CRM_ORG_HEADER]: orgSlug },
  });
  if (!response.ok) throw decodeError(response.status, await response.json().catch(() => null));
  return response.blob();
}
