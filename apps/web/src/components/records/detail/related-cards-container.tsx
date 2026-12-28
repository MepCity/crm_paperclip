"use client";

import type { RelatedListBodyContext, RelatedListDefinition } from "@/modules/types";
import { RecordPageFooter, type RecordPageFooterProps } from "./record-page-footer";
import { RelatedListCard } from "./related-list-card";

export interface RelatedCardsContainerProps {
  relatedLists: readonly RelatedListDefinition[];
  context?: RelatedListBodyContext;
  footer?: RecordPageFooterProps;
}

export function RelatedCardsContainer({
  relatedLists,
  context,
  footer,
}: RelatedCardsContainerProps) {
  if (!relatedLists) return null;
  return (
    <div data-related-cards-container className="flex flex-col gap-3">
      {relatedLists.map((definition) => (
        <RelatedListCard
          key={definition.columnKey ?? definition.id}
          definition={definition}
          context={context}
        />
      ))}
      <RecordPageFooter {...footer} />
    </div>
  );
}
