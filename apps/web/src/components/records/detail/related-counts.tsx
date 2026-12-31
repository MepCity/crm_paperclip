"use client";

import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { RELATED_LIST_PAGE_SIZE } from "./related-list-pager";

/** The counts that the cards of a page tell the rail, so that no count needs its own request. */
class RelatedCounts {
  private readonly counts = new Map<string, number>();
  /** Lists whose card shows an error; what was counted before returns once the card does. */
  private readonly failed = new Set<string>();
  private readonly listeners = new Set<() => void>();

  get = (listId: string) => (this.failed.has(listId) ? 0 : (this.counts.get(listId) ?? 0));
  set(listId: string, count: number | undefined, failed: boolean) {
    const before = this.get(listId);
    if (failed) this.failed.add(listId);
    else this.failed.delete(listId);
    if (count !== undefined) this.counts.set(listId, count);
    if (this.get(listId) === before) return;
    for (const listener of this.listeners) listener();
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
}

const CountsContext = createContext<RelatedCounts | null>(null);
const ListContext = createContext<string | null>(null);
/** Names the related list whose card is drawn inside, as its entry in the rail does. */
export const RelatedListIdProvider = ListContext.Provider;

/** One for each record page; its `key` is the record. */
export function RelatedCountsProvider({ children }: { children: ReactNode }) {
  const [counts] = useState(() => new RelatedCounts());
  return <CountsContext.Provider value={counts}>{children}</CountsContext.Provider>;
}

/**
 * For the body of a card: how many records it knows of. Undefined leaves the last count; a card
 * that shows an error instead of its records `failed`, and has none.
 */
export function useReportRelatedCount(count: number | undefined, failed = false) {
  const counts = useContext(CountsContext);
  const listId = useContext(ListContext);
  useEffect(() => {
    if (counts && listId !== null) counts.set(listId, count, failed);
  }, [counts, listId, count, failed]);
}

type Loading = { isLoading?: boolean; isError?: boolean };

/** The same for a card that reads its records page by page, and `rest` before it shows them. */
export function useReportListedCount(
  page: number,
  list: {
    data?: { records: readonly unknown[]; moreRecords?: boolean };
    isPlaceholderData?: boolean;
    isError?: boolean;
  },
  ...rest: readonly Loading[]
) {
  const { data } = list;
  useReportRelatedCount(
    data && !list.isPlaceholderData && !rest.some(({ isLoading }) => isLoading)
      ? (page - 1) * RELATED_LIST_PAGE_SIZE + data.records.length + (data.moreRecords ? 1 : 0)
      : undefined,
    [list, ...rest].some(({ isError }) => isError),
  );
}

const SHOWN_EXACTLY = 10;
const noSubscription = () => () => {};

/** What the rail writes beside a list; null for one without records. */
export function useRelatedCountText(listId: string): string | null {
  const counts = useContext(CountsContext);
  const read = () => counts?.get(listId) ?? 0;
  const count = useSyncExternalStore(counts?.subscribe ?? noSubscription, read, read);
  if (count <= 0) return null;
  return count > SHOWN_EXACTLY ? `${SHOWN_EXACTLY}+` : String(count);
}
