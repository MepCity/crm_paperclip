"use client";

import type { ModuleMetadata, RecordInput } from "@crm/core/records";
import { useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api/client/fetch";
import { invalidateModuleLists } from "@/lib/api/client/hooks";
import { useOptionalOrgSlug } from "@/lib/api/client/provider";
import { encodeInput } from "@/lib/api/wire/codec";

const BASE = "/crm/v2.2/wizards";

/** Saving with a wizard, and keeping a half-filled one. */
export function useWizardApi(metadata: ModuleMetadata) {
  const orgSlug = useOptionalOrgSlug() ?? "";
  const queryClient = useQueryClient();
  return {
    async submit(
      wizardId: string,
      form: { token: string; button: string; record: string | null },
      values: RecordInput,
    ): Promise<string> {
      const answer = (await apiFetch(orgSlug, `${BASE}/${encodeURIComponent(wizardId)}/records`, {
        method: "POST",
        body: { ...form, values: encodeInput(values, metadata) },
      })) as { data: { id: string } };
      invalidateModuleLists(queryClient, orgSlug, metadata.apiName, answer.data.id);
      return answer.data.id;
    },
    /** The values go as they were typed: a draft may hold what a record could not. */
    async keep(
      draft: { id: string; wizard: string; record: string | null; screen: string },
      values: RecordInput,
    ): Promise<void> {
      await apiFetch(orgSlug, `${BASE}/drafts`, { method: "PUT", body: { ...draft, values } });
    },
  };
}

export const deleteDraft = (orgSlug: string, id: string) =>
  apiFetch(orgSlug, `${BASE}/drafts/${encodeURIComponent(id)}`, { method: "DELETE" });
