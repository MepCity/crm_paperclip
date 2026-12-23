"use client";

import type { RelatedListBodyContext, RelatedListDefinition } from "@/modules/types";
import { RecordPageFooter } from "./record-page-footer";
import { RelatedListCard } from "./related-list-card";

export interface RelatedCardsContainerProps {
  relatedLists: readonly RelatedListDefinition[];
  context?: RelatedListBodyContext;
  /** Opens the record page's related list arrangement (Add Related List). */
  onAddRelatedList?: () => void;
}

export function RelatedCardsContainer({
  relatedLists,
  context,
  onAddRelatedList,
}: RelatedCardsContainerProps) {
  if (!relatedLists) return null;
  return (
    <div data-related-cards-container className="flex flex-col gap-3">
      {relatedLists.map((definition) => (
        <RelatedListCard key={definition.id} definition={definition} context={context} />
      ))}
      <RecordPageFooter onAddRelatedList={onAddRelatedList} />
    </div>
  );
}
