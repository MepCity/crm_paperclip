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
import {
  PRINTED_PART_SIZE,
  RELATED_LIST_PAGE_SIZE,
} from "@/components/records/detail/related-list-pager";
import { apiFetch } from "@/lib/api/client/fetch";
import { useOrgSlug } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { usePrintContent } from "@/lib/records/print-content";

export const LINKS_PAGE_SIZE = RELATED_LIST_PAGE_SIZE;

function linksPath(module: string, recordId: string, related: string) {
  return `/crm/v2.2/${[module, recordId, "links", related].map(encodeURIComponent).join("/")}`;
}

/** The rows of all pages, in as few requests as the server allows; for a page that is printed. */
async function everyPage<Row extends { id: string; module?: string }, Page extends LinkPage<Row>>(
  read: (page: number, perPage: number) => Promise<Page>,
): Promise<Page> {
  const first = await read(1, PRINTED_PART_SIZE);
  const rows = new Map<string, Row>();
  let current = first;
  for (let page = 1; ; current = await read(++page, PRINTED_PART_SIZE)) {
    // A row that somebody adds meanwhile pushes others onto the next page; none stands there twice.
    for (const row of current.records) {
      const key = `${row.module ?? ""} ${row.id}`;
      if (!rows.has(key)) rows.set(key, row);
    }
    if (!current.moreRecords || !current.records.length) break;
  }
  return { ...first, records: [...rows.values()], moreRecords: false };
}
interface LinkPage<Row> {
  records: readonly Row[];
  moreRecords: boolean;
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
  const read = async (number: number, perPage: number) => {
    const params = new URLSearchParams({ page: String(number), per_page: String(perPage) });
    if (search) params.set("search", search);
    if (sort) {
      params.set("sort_by", sort.field);
      params.set("sort_order", sort.order);
    }
    return (await apiFetch(
      orgSlug,
      `${linksPath(module, recordId, related)}?${params}`,
    )) as RecordLinkPage;
  };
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
    queryFn: () => read(page, LINKS_PAGE_SIZE),
    read,
  };
}

export function useRecordLinks(
  module: ModuleApiName,
  recordId: RecordId,
  related: ModuleApiName,
  page: number,
  search: string,
  sort?: SortSpec,
) {
  const orgSlug = useOrgSlug();
  const printing = usePrintContent();
  const { read, ...query } = linksQuery(orgSlug, module, recordId, related, page, search, sort);
  return useQuery({
    ...query,
    ...(printing
      ? { queryKey: [...query.queryKey, "all-pages"], queryFn: () => everyPage(read) }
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
    queries: related.map((name) => {
      const { read: _, ...query } = linksQuery(orgSlug, module, recordId, name, 1, "");
      return query;
    }),
    combine: (results) =>
      Object.fromEntries(results.map((result, index) => [related[index], result.data?.total ?? 0])),
  });
}

const connectionsPath = (module: string, recordId: string) =>
  `/crm/v2.1/${encodeURIComponent(module)}/${encodeURIComponent(recordId)}/connected_records`;

/** The records of any module that are connected to one. */
export function useConnections(module: ModuleApiName, recordId: RecordId, page: number) {
  const orgSlug = useOrgSlug();
  const printing = usePrintContent();
  const read = async (number: number, perPage: number) =>
    (await apiFetch(
      orgSlug,
      `${connectionsPath(module, recordId)}?page=${number}&per_page=${perPage}`,
    )) as ConnectedRecordPage;
  return useQuery({
    queryKey: [
      ...[...apiKeys.links(orgSlug), module, recordId, "connected", page],
      ...(printing ? ["all-pages"] : []),
    ],
    enabled: isConnectedModule(module),
    // The rail asks for the count and the card, drawn a moment later, for the same page.
    staleTime: 5_000,
    queryFn: () => (printing ? everyPage(read) : read(page, LINKS_PAGE_SIZE)),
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
