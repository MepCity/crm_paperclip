"use client";

import { usePrintContent } from "@/lib/records/print-content";
import { UiText } from "@/lib/records/ui-text";

export interface RelatedListPagerProps {
  page: number;
  moreRecords: boolean | undefined;
  onPageChange: (page: number) => void;
}

/** Previous / next under a related list that holds more than one page; otherwise nothing. */
export function RelatedListPager({ page, moreRecords, onPageChange }: RelatedListPagerProps) {
  if (usePrintContent() || (page === 1 && !moreRecords)) return null;
  const className = "text-primary hover:underline disabled:text-text-muted disabled:no-underline";
  return (
    <div data-part="pager" className="flex justify-end gap-3 px-2 py-2 text-md">
      <button
        type="button"
        className={className}
        disabled={page === 1}
        onClick={() => onPageChange(page - 1)}
      >
        <UiText k="records.list.previous" />
      </button>
      <button
        type="button"
        className={className}
        disabled={!moreRecords}
        onClick={() => onPageChange(page + 1)}
      >
        <UiText k="records.list.next" />
      </button>
    </div>
  );
}
