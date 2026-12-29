import {
  CLIENT_CODE_LIMITS,
  type OfferedWidget,
  type PageScript,
  type ScriptFailure,
  type ScriptPage,
} from "@crm/core/client-code/model";
import { isAppError, ValidationError } from "@crm/core/errors";
import { apiFetch, CRM_ORG_HEADER } from "@/lib/api/client/fetch";
import { uploadFile } from "@/lib/api/client/upload";
import { decodeError, UnexpectedApiError } from "@/lib/api/wire/errors";
import type { CallAnswer } from "./frame";
import type { KeptBack } from "./outside";

/** How long a page waits for the files of a script. */
const FILE_MS = 10_000;
const files = new Map<string, Promise<string>>();

/** The text of a static resource; pages opened later in this tab use it again. */
export function fetchResource(orgSlug: string, id: string, version: number): Promise<string> {
  const key = `${orgSlug}/${id}/${version}`;
  const known = files.get(key);
  if (known) return known;
  const reading = fetch(`/crm/v2.2/client_code/resources/${encodeURIComponent(id)}`, {
    credentials: "same-origin",
    headers: { [CRM_ORG_HEADER]: orgSlug },
    signal: AbortSignal.timeout(FILE_MS),
  }).then((response) => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.text();
  });
  files.set(key, reading);
  // The newest few: they are large.
  if (files.size > CLIENT_CODE_LIMITS.resourcesPerPage)
    files.delete(files.keys().next().value ?? "");
  reading.catch(() => files.delete(key));
  return reading;
}

export const fetchPageScripts = async (orgSlug: string, module: string, page: ScriptPage) =>
  (await apiFetch(
    orgSlug,
    `/crm/v2.2/client_code/scripts?${new URLSearchParams({ module, page })}`,
    { background: true },
  )) as { scripts: PageScript[]; kept_back: KeptBack };

export const fetchOfferedWidgets = async (orgSlug: string, module?: string) =>
  (
    (await apiFetch(
      orgSlug,
      `/crm/v2.2/client_code/widgets${module ? `?${new URLSearchParams({ module })}` : ""}`,
      { background: true },
    )) as { widgets: OfferedWidget[] }
  ).widgets;

export interface WidgetAddress {
  name: string;
  address: string;
  sandbox: string;
  /** Its files are ours and run without an origin. */
  internal: boolean;
}
export const fetchWidgetFrame = async (orgSlug: string, id: string) =>
  (await apiFetch(orgSlug, `/crm/v2.2/client_code/widgets/${encodeURIComponent(id)}`, {
    background: true,
  })) as WidgetAddress;

export const reportFailure = async (orgSlug: string, id: string, failure: ScriptFailure) => {
  await apiFetch(orgSlug, `/crm/v2.2/client_code/scripts/${encodeURIComponent(id)}/failure`, {
    method: "POST",
    body: failure,
    background: true,
  });
};

/** One record request of a script or widget, done by the server as the person who looks. */
export async function callAsPerson(
  orgSlug: string,
  source: { kind: "script" | "widget"; id: string },
  request: readonly unknown[],
): Promise<CallAnswer> {
  try {
    return (await apiFetch(orgSlug, "/crm/v2.2/client_code/calls", {
      method: "POST",
      body: { source, request },
      // A script must not move the page to sign-in while somebody fills in a form.
      background: true,
    })) as CallAnswer;
  } catch (error) {
    return {
      error: { code: "refused", message: error instanceof Error ? error.message : "" },
    };
  }
}

export type FileRequest =
  | readonly ["attach" | "upload", string, string, { name: string; type: string }]
  | readonly ["get", string, string, string];

/** Why a file of a widget was refused, where the server has no sentence in the person's language. */
export interface FileTexts {
  size: string;
  type: string;
  /** An attachment that is only a link. */
  link: string;
  /** More read at once than a widget may. */
  busy: string;
  failed: string;
}

/** The bytes of an answer, counted while they come: a compressed one does not tell its length. */
async function bytesOf(
  response: Response,
  weigh: (bytes: number) => boolean,
): Promise<ArrayBuffer | "size" | "busy"> {
  const reader = response.body?.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (let part = await reader?.read(); part?.value; part = await reader?.read()) {
    size += part.value.byteLength;
    const fits = weigh(part.value.byteLength);
    if (!fits || size > CLIENT_CODE_LIMITS.fileBytes) {
      await reader?.cancel();
      return size > CLIENT_CODE_LIMITS.fileBytes ? "size" : "busy";
    }
    chunks.push(part.value);
  }
  return new Blob(chunks).arrayBuffer();
}

/**
 * One file a widget adds to the attachments of a record, uploads for a field or reads, done by the
 * server as the person who looks. The bytes of a file that was read come beside the answer;
 * `weigh` hears of them as they come and says whether there is room for more.
 */
export async function fileAsPerson(
  orgSlug: string,
  widget: string,
  request: FileRequest,
  bytes: ArrayBuffer | undefined,
  texts: FileTexts,
  weigh: (bytes: number) => boolean,
): Promise<[CallAnswer, ArrayBuffer?]> {
  const path = (more: Record<string, string>) =>
    `/crm/v2.2/client_code/files?${new URLSearchParams({ widget, module: request[1], ...more })}`;
  const tooLarge: [CallAnswer] = [{ error: { code: "file_too_large", message: texts.size } }];
  try {
    if (request[0] === "get") {
      const [, , record, id] = request;
      const response = await fetch(path({ record, file: id }), {
        credentials: "same-origin",
        headers: { [CRM_ORG_HEADER]: orgSlug },
      });
      if (!response.ok) throw decodeError(response.status, await response.json().catch(() => null));
      const read = await bytesOf(response, weigh);
      if (read === "size") return tooLarge;
      if (read === "busy") return [{ error: { code: "busy", message: texts.busy } }];
      const name = /filename\*=UTF-8''([^;]+)/.exec(
        response.headers.get("Content-Disposition") ?? "",
      );
      const type = response.headers.get("Content-Type") ?? "";
      return [{ value: { name: decodeURIComponent(name?.[1] ?? id), type } }, read];
    }
    const [work, , place, { name, type }] = request;
    if (!bytes || bytes.byteLength > CLIENT_CODE_LIMITS.fileBytes) return tooLarge;
    const file = new File([bytes], name, { type });
    if (work === "upload") {
      const answer = await uploadFile(orgSlug, path({ field: place }), file);
      return [{ value: (answer as { data: unknown[] }).data[0] }];
    }
    const form = new FormData();
    form.set("file", file);
    const answer = await apiFetch(orgSlug, path({ record: place }), { method: "POST", form });
    const { id, Size: size } = (answer as { data: { details: { id: string; Size: number } }[] })
      .data[0]?.details ?? { id: "", Size: 0 };
    return [{ value: { id, name, size } }];
  } catch (error) {
    const status = error instanceof UnexpectedApiError ? error.status : 0;
    if (status === 413) return tooLarge;
    const known = { 409: texts.link, 415: texts.type }[status] ?? texts.failed;
    const message = isAppError(error) ? error.message : known;
    const fields = error instanceof ValidationError ? { fields: error.fieldErrors } : {};
    return [{ error: { code: isAppError(error) ? error.code : "refused", message, ...fields } }];
  }
}
