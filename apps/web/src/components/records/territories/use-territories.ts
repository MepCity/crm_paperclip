"use client";

import type { ModuleApiName } from "@crm/core/records";
import type { TerritoryChange, TerritoryChoice } from "@crm/core/records/territories";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api/client/fetch";
import { invalidateModuleLists } from "@/lib/api/client/hooks";
import { useOrgSlug } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";

const path = (module: string) => `/crm/v2.2/${module}/actions/territories`;

/** The hierarchy, asked for only where the module has the field. */
export function useTerritoryChoices(module: string, enabled: boolean) {
  const orgSlug = useOrgSlug();
  return useQuery({
    queryKey: [...apiKeys.module(orgSlug, module), "territories"],
    queryFn: async () =>
      ((await apiFetch(orgSlug, path(module))) as { territories: TerritoryChoice[] }).territories,
    enabled,
  });
}

export function useAssignTerritories(module: ModuleApiName) {
  const orgSlug = useOrgSlug();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, ...change }: TerritoryChange & { ids: readonly string[] }) =>
      apiFetch(orgSlug, path(module), { method: "POST", body: { ids, ...change } }),
    onSuccess: (_result, { ids }) => {
      invalidateModuleLists(queryClient, orgSlug, module);
      for (const id of ids)
        void queryClient.invalidateQueries({ queryKey: apiKeys.record(orgSlug, module, id) });
    },
  });
}
