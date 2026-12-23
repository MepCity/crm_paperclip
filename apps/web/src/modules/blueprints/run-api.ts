import type {
  BlueprintJob,
  BlueprintStatus,
  FormItem,
  OfferedTransition,
  TakeTransitionInput,
} from "@crm/core/blueprints";
import { apiFetch, CRM_ORG_HEADER } from "@/lib/api/client/fetch";

export type { BlueprintJob, BlueprintStatus, FormItem, OfferedTransition };

/** What a member sends for a transition; the address names the record. */
export type TransitionBody = Omit<TakeTransitionInput, "module" | "recordId">;

const recordPath = (module: string, recordId: string) =>
  `/crm/v2.2/${encodeURIComponent(module)}/${encodeURIComponent(recordId)}`;

/** Null when no process holds the record. */
export const fetchBlueprintStatus = async (orgSlug: string, module: string, recordId: string) =>
  (await apiFetch(orgSlug, `${recordPath(module, recordId)}/blueprint`)) as BlueprintStatus | null;

/** Takes the transition, or keeps the form as a draft; answers where the record stands then. */
export const sendTransition = async (
  orgSlug: string,
  module: string,
  recordId: string,
  body: TransitionBody,
  { draft = false }: { draft?: boolean } = {},
) =>
  (await apiFetch(orgSlug, `${recordPath(module, recordId)}/blueprint`, {
    method: draft ? "PUT" : "POST",
    body,
  })) as BlueprintStatus | null;

export const fetchBlueprintJobs = async (orgSlug: string, scope: "mine" | "all") =>
  (
    (await apiFetch(orgSlug, `/crm/v2.2/blueprint_jobs?scope=${scope}`)) as {
      items: BlueprintJob[];
    }
  ).items;

/** Puts one file on the record and answers its id, or null when the server refused it. */
export async function uploadTransitionFile(
  orgSlug: string,
  module: string,
  recordId: string,
  file: File,
): Promise<string | null> {
  const form = new FormData();
  form.set("file", file, file.name);
  const response = await fetch(`${recordPath(module, recordId)}/Attachments`, {
    method: "POST",
    credentials: "same-origin",
    headers: { [CRM_ORG_HEADER]: orgSlug },
    body: form,
  });
  if (!response.ok) return null;
  const body = (await response.json()) as { data?: { details?: { id?: string } }[] };
  return body.data?.[0]?.details?.id ?? null;
}
