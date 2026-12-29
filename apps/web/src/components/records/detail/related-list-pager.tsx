"use client";

import { useEffect, useState } from "react";
import { ListChevron } from "@/components/records/list/record-table-footer";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePrintContent } from "@/lib/records/print-content";

/** Rows on one page of a related list. */
export const RELATED_LIST_PAGE_SIZE = 10;
/** A printed list has all rows; larger parts need fewer requests. */
export const PRINTED_PART_SIZE = 100;

export const useRelatedListPageSize = () =>
  usePrintContent() ? PRINTED_PART_SIZE : RELATED_LIST_PAGE_SIZE;

export interface RelatedListPagerProps {
  /** The page that was asked for. */
  page: number;
  /** The rows of the page before are still there. */
  loading: boolean | undefined;
  /** Rows that are there. */
  count: number;
  moreRecords: boolean | undefined;
  onPageChange: (page: number) => void;
}

/** The range between two arrows under a list that has more than one page; otherwise nothing. */
export function RelatedListPager({
  page,
  loading = false,
  count,
  moreRecords,
  onPageChange,
}: RelatedListPagerProps) {
  const t = useUiTranslations();
  /** The page whose rows are there. */
  const [shown, setShown] = useState(page);
  if (!loading && shown !== page) setShown(page);
  // The last row of a page can be removed here or by somebody else.
  const emptied = !loading && page > 1 && count === 0;
  useEffect(() => {
    if (emptied) onPageChange(page - 1);
  }, [emptied, onPageChange, page]);
  if (usePrintContent() || (shown === 1 && page === 1 && !moreRecords)) return null;
  const from = (shown - 1) * RELATED_LIST_PAGE_SIZE + 1;
  const className =
    "inline-flex size-6 cursor-pointer items-center justify-center disabled:cursor-default disabled:text-text-disabled";
  return (
    <div data-part="pager" className="flex items-center justify-end gap-2 px-2 py-2 text-md">
      <button
        type="button"
        className={className}
        aria-label={t("records.list.previous")}
        disabled={loading || page === 1}
        onClick={() => onPageChange(page - 1)}
      >
        <ListChevron direction="previous" />
      </button>
      {count > 0 ? (
        <span data-part="range">
          {from} - {from + count - 1}
        </span>
      ) : null}
      <button
        type="button"
        className={className}
        aria-label={t("records.list.next")}
        disabled={loading || !moreRecords}
        onClick={() => onPageChange(page + 1)}
      >
        <ListChevron direction="next" />
      </button>
    </div>
  );
}
