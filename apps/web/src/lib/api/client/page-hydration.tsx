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
  useRef,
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
  }, [client, org, service, state]);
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
  return (
    <HydrationBoundary state={state}>
      <PageData.Provider value={page}>{children}</PageData.Provider>
    </HydrationBoundary>
  );
}

/** A server read replaces the initial request. Mounts without a fresh server read still refetch. */
export function usePageRefetchOnMount() {
  const page = useContext(PageData);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useCallback(
    ({ queryHash, state }: Pick<Query, "queryHash" | "state">) => {
      if (!page?.initial.has(queryHash) || state.isInvalidated) return true;
      // Several parts can subscribe in the same render. Later mounts use the normal policy.
      if (mounted.current) queueMicrotask(() => page.initial.delete(queryHash));
      return false;
    },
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
