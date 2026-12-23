import {
  CLIENT_CODE_LIMITS,
  type OfferedWidget,
  type PageScript,
  type ScriptFailure,
  type ScriptPage,
} from "@crm/core/client-code/model";
import { apiFetch, CRM_ORG_HEADER } from "@/lib/api/client/fetch";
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
