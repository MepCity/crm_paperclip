"use client";

import type { RecordData } from "@crm/core/records";
import { BoardCardActions } from "@/components/records/board/board-card-actions";

/** The task and add-activity buttons in the corner of a deal card; both open the create form. */
export function DealCardActions({
  orgSlug,
  deal,
  overdue,
}: {
  orgSlug: string;
  deal: RecordData;
  overdue: boolean;
}) {
  return (
    <BoardCardActions
      orgSlug={orgSlug}
      module="Deals"
      record={deal}
      name={String(deal.fields.Deal_Name ?? "")}
      overdue={overdue}
      taskShortcut
    />
  );
}
