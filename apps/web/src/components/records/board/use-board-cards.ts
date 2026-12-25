"use client";

import type { Criteria, ListQuery, RecordData } from "@crm/core/records";
import { useQueries } from "@tanstack/react-query";
import { useState } from "react";
import { listTogether } from "@/lib/api/client/list-together";
import { useClientRecordService } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { combineCriteriaAnd } from "@/lib/records/filter-criteria";

export interface BoardCardColumn {
  key: string;
  criteria: Criteria;
}
export interface BoardColumnCards {
  records: readonly RecordData[];
  /** Loads the next page of this column; undefined once every record is shown. */
  showMore?: () => void;
}

/**
 * The cards of every column of a board: the list query of the page narrowed to the column, one
 * page at a time. Another view, filter, sort or page size starts again from the first page.
 */
export function useBoardCards({
  module,
  orgSlug,
  query,
  columns,
  enabled = true,
}: {
  module: string;
  orgSlug: string;
  query: Omit<ListQuery, "page">;
  columns: readonly BoardCardColumn[];
  enabled?: boolean;
}): { cards: ReadonlyMap<string, BoardColumnCards>; loading: boolean } {
  const service = useClientRecordService();
  const scope = JSON.stringify([module, query]);
  const [shown, setShown] = useState<{ scope: string; pages: Record<string, number> }>({
    scope,
    pages: {},
  });
  const pages = shown.scope === scope ? shown.pages : {};
  const requests = columns.flatMap((column) =>
    Array.from({ length: pages[column.key] ?? 1 }, (_, index) => {
      const filters = combineCriteriaAnd([query.filters, column.criteria]);
      return { key: column.key, query: { ...query, page: index + 1, ...(filters && { filters }) } };
    }),
  );
  const results = useQueries({
    queries: requests.map((request) => ({
      queryKey: apiKeys.list(orgSlug, module, request.query),
      queryFn: () => listTogether(service, module, request.query),
      enabled,
    })),
  });
  const cards = new Map<string, BoardColumnCards>();
  for (const column of columns) {
    const own = results.filter((_, index) => requests[index]?.key === column.key);
    // A record that moved between two reads could be on both pages.
    const records = new Map(
      own.flatMap((result) => result.data?.records ?? []).map((record) => [record.id, record]),
    );
    cards.set(column.key, {
      records: [...records.values()],
      ...(own.at(-1)?.data?.moreRecords
        ? {
            showMore: () => setShown({ scope, pages: { ...pages, [column.key]: own.length + 1 } }),
          }
        : {}),
    });
  }
  return {
    cards,
    loading: results.some(
      (result, index) => requests[index]?.query.page === 1 && result.isLoading && !result.data,
    ),
  };
}
