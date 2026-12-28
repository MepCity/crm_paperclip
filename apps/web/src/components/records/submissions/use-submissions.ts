"use client";

import type { SubmissionDecisionInput, SubmissionPage, SubmissionReview } from "@crm/core/webforms";
import { isWebformModule } from "@crm/core/webforms/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api/client/fetch";
import { invalidateModuleLists } from "@/lib/api/client/hooks";
import { useOrgSlug } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";

const PATH = "/crm/v2.1/webform_submissions";
export const SUBMISSIONS_PAGE_SIZE = 20;

const submissionsKey = (orgSlug: string) => [...apiKeys.root(orgSlug), "submissions"] as const;

export interface SubmissionListFilter {
  module?: string;
  formId?: string;
  state?: "waiting" | "decided";
  page?: number;
  kind?: "unique" | "duplicate";
  ownerId?: string;
  notice?: boolean;
}

export function useSubmissions({
  module,
  formId,
  state = "waiting",
  page = 1,
  kind,
  ownerId,
  notice,
}: SubmissionListFilter) {
  const orgSlug = useOrgSlug();
  const params = new URLSearchParams({
    state,
    page: String(page),
    per_page: String(SUBMISSIONS_PAGE_SIZE),
  });
  if (module) params.set("module", module);
  if (formId) params.set("form_id", formId);
  if (kind) params.set("kind", kind);
  if (ownerId) params.set("owner_id", ownerId);
  if (notice) params.set("notice", "1");
  const query = params.toString();
  return useQuery({
    queryKey: [...submissionsKey(orgSlug), "list", query],
    enabled: module === undefined || isWebformModule(module),
    queryFn: async () => (await apiFetch(orgSlug, `${PATH}?${query}`)) as SubmissionPage,
    // Visitors and colleagues change this list, not this screen.
    refetchOnMount: "always",
  });
}

export function useSubmission(id: string) {
  const orgSlug = useOrgSlug();
  return useQuery({
    queryKey: [...submissionsKey(orgSlug), "one", id],
    queryFn: async () =>
      (await apiFetch(orgSlug, `${PATH}/${encodeURIComponent(id)}`)) as SubmissionReview,
    refetchOnMount: "always",
  });
}

export function useDecideSubmission(submission: Pick<SubmissionReview, "id" | "module">) {
  const orgSlug = useOrgSlug();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ action, ...body }: SubmissionDecisionInput) =>
      (await apiFetch(orgSlug, `${PATH}/${encodeURIComponent(submission.id)}/actions/${action}`, {
        method: "POST",
        body,
      })) as { recordId: string | null },
    // Also after a failure: somebody else may have decided it first.
    onSettled: (result) => {
      void queryClient.invalidateQueries({ queryKey: submissionsKey(orgSlug) });
      invalidateModuleLists(queryClient, orgSlug, submission.module, result?.recordId ?? undefined);
    },
  });
}
