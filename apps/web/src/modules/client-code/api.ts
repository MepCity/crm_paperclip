import type { PageScript, ScriptFailure, ScriptPage } from "@crm/core/client-code/model";
import { apiFetch } from "@/lib/api/client/fetch";
import type { CallAnswer } from "./frame";

export const fetchPageScripts = async (orgSlug: string, module: string, page: ScriptPage) =>
  (
    (await apiFetch(
      orgSlug,
      `/crm/v2.2/client_code/scripts?${new URLSearchParams({ module, page })}`,
      { background: true },
    )) as { scripts: PageScript[] }
  ).scripts;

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
