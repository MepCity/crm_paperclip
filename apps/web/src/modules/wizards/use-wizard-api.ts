"use client";

import type { ButtonResult } from "@crm/core/functions";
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
    ): Promise<{ id: string; functionResults?: ButtonResult[] }> {
      const answer = (await apiFetch(orgSlug, `${BASE}/${encodeURIComponent(wizardId)}/records`, {
        method: "POST",
        body: { ...form, values: encodeInput(values, metadata) },
      })) as { data: { id: string; functionResults?: ButtonResult[] } };
      invalidateModuleLists(queryClient, orgSlug, metadata.apiName, answer.data.id);
      return answer.data;
    },
    async runButton(
      wizardId: string,
      screen: string,
      item: string,
      record: string | null,
      values: RecordInput,
    ) {
      const { data } = await askWizardTool<ButtonResult>(orgSlug, wizardId, {
        kind: "button",
        screen,
        item,
        record,
        values,
      });
      void queryClient.invalidateQueries();
      return data;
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

export async function askWizardTool<T>(
  orgSlug: string,
  wizardId: string,
  body: {
    kind: "element" | "button";
    screen: string;
    item: string;
    record: string | null;
    values: unknown;
  },
  signal?: AbortSignal,
) {
  return (await apiFetch(orgSlug, `${BASE}/${encodeURIComponent(wizardId)}/tools`, {
    method: "POST",
    body,
    background: body.kind === "element",
    signal,
  })) as { data: T };
}
