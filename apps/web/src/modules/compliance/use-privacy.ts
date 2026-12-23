"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api/client/fetch";
import type { Privacy } from "./types";

const PATH = "/crm/v2.2/data_privacy";
const KEY = "data-privacy";

/** Whether records of the module have a data privacy section. */
export function usePrivacyModule(orgSlug: string, module: string): boolean {
  const { data } = useQuery({
    queryKey: [KEY, orgSlug],
    queryFn: async () => (await apiFetch(orgSlug, PATH)) as { modules: string[] },
    retry: false,
    staleTime: 60_000,
    enabled: orgSlug !== "",
  });
  return data?.modules?.includes(module) ?? false;
}

export function usePrivacy(orgSlug: string, module: string, recordId: string) {
  const enabled = usePrivacyModule(orgSlug, module);
  const client = useQueryClient();
  const queryKey = [KEY, orgSlug, module, recordId];
  const { data } = useQuery({
    queryKey,
    queryFn: async () =>
      (await apiFetch(
        orgSlug,
        `${PATH}/${encodeURIComponent(module)}/${encodeURIComponent(recordId)}`,
      )) as { privacy: Privacy | null },
    retry: false,
    enabled,
  });
  return {
    privacy: enabled ? (data?.privacy ?? null) : null,
    refresh: () => client.invalidateQueries({ queryKey }),
  };
}
