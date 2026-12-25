"use client";

import {
  type DehydratedState,
  HydrationBoundary,
  type Query,
  useQueryClient,
} from "@tanstack/react-query";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import type { ModuleSettings } from "./http-record-service";
import { useClientRecordService, useOrgSlug } from "./provider";

const PageData = createContext<{
  initial: Set<string>;
  renderedAt: number;
} | null>(null);

export function PageHydration({
  state,
  renderedAt,
  children,
}: {
  state: DehydratedState;
  renderedAt: number;
  children: ReactNode;
}) {
  const service = useClientRecordService();
  const org = useOrgSlug();
  const client = useQueryClient();
  const page = useMemo(
    () => ({
      initial: new Set(
        state.queries
          .filter(({ queryKey, state: snapshot }) => {
            const cached = client.getQueryState(queryKey);
            return (
              !cached ||
              cached.data === snapshot.data ||
              cached.dataUpdatedAt < snapshot.dataUpdatedAt
            );
          })
          .map(({ queryHash }) => queryHash),
      ),
      renderedAt,
    }),
    [client, state, renderedAt],
  );
  useLayoutEffect(() => {
    for (const { queryKey, state: queryState } of state.queries) {
      const [root, scope, kind, module] = queryKey;
      if (root === "crm" && scope === org && kind === "module" && queryKey.length === 4) {
        const cached = client.getQueryState(queryKey);
        const source =
          cached && cached.dataUpdatedAt >= queryState.dataUpdatedAt ? cached : queryState;
        const settings = source.data as ModuleSettings | undefined;
        if (settings?.apiName === module && settings?.revision) service.seedModule?.(settings);
      }
    }
    return client.getQueryCache().subscribe((event) => {
      const { query } = event;
      if (!page.initial.has(query.queryHash)) return;
      if (
        event.type === "removed" ||
        (event.type === "updated" && event.action.type === "success")
      ) {
        page.initial.delete(query.queryHash);
      } else if (event.type === "observerRemoved" && query.getObserversCount() === 0) {
        // A late part of the same screen can reuse the snapshot while any part still observes it.
        // Give observers replaced in the same commit a chance to subscribe.
        queueMicrotask(() => {
          if (query.getObserversCount() === 0) page.initial.delete(query.queryHash);
        });
      }
    });
  }, [client, org, page, service, state]);
  return (
    <HydrationBoundary state={state}>
      <PageData.Provider value={page}>{children}</PageData.Provider>
    </HydrationBoundary>
  );
}

/** A server read replaces the initial request. Mounts without a fresh server read still refetch. */
export function usePageRefetchOnMount() {
  const page = useContext(PageData);
  return useCallback(
    ({ queryHash, state }: Pick<Query, "queryHash" | "state">) =>
      state.isInvalidated || !page?.initial.has(queryHash),
    [page],
  );
}

const subscribe = () => () => {};
const browserTime = () => null;

/** The HTML and its first client render use the same instant for relative date labels. */
export function usePageRenderTime(): number | null {
  const page = useContext(PageData);
  return useSyncExternalStore(subscribe, browserTime, () => page?.renderedAt ?? null);
}
