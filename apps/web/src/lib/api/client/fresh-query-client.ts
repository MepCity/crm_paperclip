import {
  type InvalidateOptions,
  type InvalidateQueryFilters,
  QueryClient,
  type QueryKey,
} from "@tanstack/react-query";

/**
 * A query client whose invalidation also reaches a first load that is still on its way. The
 * library keeps such a request and shows its answer, although it was read before the change that
 * asked for the refresh: a post written while the wall loads would not show up.
 */
export class FreshQueryClient extends QueryClient {
  override invalidateQueries<TTaggedQueryKey extends QueryKey = QueryKey>(
    filters?: InvalidateQueryFilters<TTaggedQueryKey>,
    options?: InvalidateOptions,
  ): Promise<void> {
    const refetched = filters?.refetchType ?? filters?.type ?? "active";
    if (refetched === "active" || refetched === "all") {
      for (const query of this.getQueryCache().findAll(filters)) {
        const firstLoad = query.state.fetchStatus !== "idle" && query.state.data === undefined;
        // Silent: the screen stays in its loading state, the refetch below takes over.
        if (firstLoad && query.isActive()) void query.cancel({ silent: true });
      }
    }
    return super.invalidateQueries(filters, options);
  }
}
