"use client";

import {
  DEAL_TEAM_MODULE,
  type SplitKind,
  type TeamMemberInput,
  type TeamView,
} from "@crm/core/records/deal-team";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api/client/fetch";
import { invalidateModuleLists } from "@/lib/api/client/hooks";
import { useOrgSlug } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";

export type DealTeam = TeamView & { people: readonly { id: string; name: string }[] };

const path = (dealId: string) => `/crm/v2.1/${DEAL_TEAM_MODULE}/${dealId}/Deal_Team`;

/** Null while team selling is off or the reader may not see teams. */
export function useDealTeam(dealId: string) {
  const orgSlug = useOrgSlug();
  return useQuery({
    // Under the record: every change of the deal asks for the shares again.
    queryKey: [...apiKeys.record(orgSlug, DEAL_TEAM_MODULE, dealId), "team"],
    queryFn: async () =>
      ((await apiFetch(orgSlug, path(dealId))) as { Deal_Team: DealTeam | null }).Deal_Team,
  });
}

export type TeamChange =
  | { kind: "add"; members: readonly TeamMemberInput[] }
  | { kind: "preferred" }
  | { kind: "change"; member: TeamMemberInput }
  | { kind: "remove"; user: string; split?: SplitKind };

export function useChangeDealTeam(dealId: string) {
  const orgSlug = useOrgSlug();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (change: TeamChange) => {
      if (change.kind === "remove") {
        const query = new URLSearchParams({ user: change.user });
        if (change.split) query.set("split", change.split);
        return apiFetch(orgSlug, `${path(dealId)}?${query}`, { method: "DELETE" });
      }
      return apiFetch(orgSlug, path(dealId), {
        method: change.kind === "change" ? "PUT" : "POST",
        body:
          change.kind === "change"
            ? change.member
            : change.kind === "add"
              ? { members: change.members }
              : { preferred: true },
      });
    },
    onSuccess: () => {
      invalidateModuleLists(queryClient, orgSlug, DEAL_TEAM_MODULE);
      void queryClient.invalidateQueries({
        queryKey: apiKeys.record(orgSlug, DEAL_TEAM_MODULE, dealId),
      });
    },
  });
}
