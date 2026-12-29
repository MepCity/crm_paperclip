"use client";

import type {
  ConnectedRecordPage,
  ModuleApiName,
  RecordId,
  RecordLinkPage,
  SortSpec,
} from "@crm/core/records";
import { isConnectedModule } from "@crm/core/records/record-links";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { RELATED_LIST_PAGE_SIZE } from "@/components/records/detail/related-list-pager";
import { apiFetch } from "@/lib/api/client/fetch";
import { useOrgSlug } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";

export const LINKS_PAGE_SIZE = RELATED_LIST_PAGE_SIZE;

function linksPath(module: string, recordId: string, related: string) {
  return `/crm/v2.2/${[module, recordId, "links", related].map(encodeURIComponent).join("/")}`;
}

function linksQuery(
  orgSlug: string,
  module: string,
  recordId: string,
  related: string,
  page: number,
  search: string,
  sort?: SortSpec,
) {
  const params = new URLSearchParams({ page: String(page), per_page: String(LINKS_PAGE_SIZE) });
  if (search) params.set("search", search);
  if (sort) {
    params.set("sort_by", sort.field);
    params.set("sort_order", sort.order);
  }
  return {
    queryKey: [
      ...apiKeys.links(orgSlug),
      module,
      recordId,
      related,
      page,
      search,
      ...(sort ? [sort] : []),
    ],
    queryFn: async () =>
      (await apiFetch(
        orgSlug,
        `${linksPath(module, recordId, related)}?${params}`,
      )) as RecordLinkPage,
  };
}

export function useRecordLinks(
  module: ModuleApiName,
  recordId: RecordId,
  related: ModuleApiName,
  page: number,
  search: string,
  sort?: SortSpec,
  all = false,
) {
  const orgSlug = useOrgSlug();
  const query = linksQuery(orgSlug, module, recordId, related, page, search, sort);
  return useQuery({
    ...query,
    ...(all
      ? {
          queryKey: [...query.queryKey, "all-pages"],
          queryFn: async () => {
            const first = await query.queryFn();
            const records = [...first.records];
            let current = first;
            for (let next = page + 1; current.moreRecords && current.records.length; next += 1) {
              current = await linksQuery(
                orgSlug,
                module,
                recordId,
                related,
                next,
                search,
                sort,
              ).queryFn();
              records.push(...current.records);
            }
            return { ...first, records, moreRecords: false };
          },
        }
      : {}),
    // Same list: keep its rows while another page or search loads.
    placeholderData: (previous, query) =>
      query?.queryKey[4] === recordId && query.queryKey[5] === related ? previous : undefined,
  });
}

/** How many records of each module are linked; shares its request with the open card. */
export function useLinkCounts(
  module: ModuleApiName,
  recordId: RecordId,
  related: readonly ModuleApiName[],
): Readonly<Record<string, number>> {
  const orgSlug = useOrgSlug();
  return useQueries({
    queries: related.map((name) => linksQuery(orgSlug, module, recordId, name, 1, "")),
    combine: (results) =>
      Object.fromEntries(results.map((result, index) => [related[index], result.data?.total ?? 0])),
  });
}

const connectionsPath = (module: string, recordId: string) =>
  `/crm/v2.1/${encodeURIComponent(module)}/${encodeURIComponent(recordId)}/connected_records`;

/** The records of any module that are connected to one. */
export function useConnections(module: ModuleApiName, recordId: RecordId, page: number) {
  const orgSlug = useOrgSlug();
  return useQuery({
    queryKey: [...apiKeys.links(orgSlug), module, recordId, "connected", page],
    enabled: isConnectedModule(module),
    // The rail asks for the count and the card, drawn a moment later, for the same page.
    staleTime: 5_000,
    queryFn: async () =>
      (await apiFetch(
        orgSlug,
        `${connectionsPath(module, recordId)}?page=${page}&per_page=${LINKS_PAGE_SIZE}`,
      )) as ConnectedRecordPage,
    placeholderData: (previous, query) => (query?.queryKey[4] === recordId ? previous : undefined),
  });
}

export function useChangeConnections(module: ModuleApiName, recordId: RecordId) {
  const orgSlug = useOrgSlug();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ method, body }: { method: "POST" | "DELETE"; body: unknown }) =>
      apiFetch(orgSlug, connectionsPath(module, recordId), { method, body }),
    // Also after a failure: the other record may have been deleted meanwhile.
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: apiKeys.links(orgSlug) }),
        queryClient.invalidateQueries({ queryKey: apiKeys.timelines(orgSlug) }),
      ]),
  });
}

export function useChangeRecordLinks(
  module: ModuleApiName,
  recordId: RecordId,
  related: ModuleApiName,
) {
  const orgSlug = useOrgSlug();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ method, ids }: { method: "POST" | "DELETE"; ids: readonly RecordId[] }) =>
      apiFetch(orgSlug, linksPath(module, recordId, related), { method, body: { ids } }),
    // Also after a failure: the other record may have been deleted meanwhile.
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: apiKeys.links(orgSlug) }),
        queryClient.invalidateQueries({ queryKey: apiKeys.timelines(orgSlug) }),
      ]),
  });
}
