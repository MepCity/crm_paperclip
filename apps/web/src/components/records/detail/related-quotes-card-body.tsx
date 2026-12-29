"use client";

import type { RecordData, RecordId } from "@crm/core/records";
import { useRecordLabel } from "@/i18n/record-labels";
import { RelatedRecordsTable } from "./related-records-table";

const QUOTES_CARD_COLUMNS = [
  "Subject",
  "Quote_Stage",
  "Grand_Total",
  "Deal_Name",
  "Contact_Name",
  "Account_Name",
  "Owner",
] as const;

export interface RelatedQuotesCardBodyProps {
  managerRecord: RecordData;
  filterField?: string;
  columns?: readonly string[];
  quoteRecordPath: (recordId: RecordId) => string;
}

export function RelatedQuotesCardBody({
  managerRecord,
  filterField = "Quoted_Items.Product_Name",
  columns = QUOTES_CARD_COLUMNS,
  quoteRecordPath,
}: RelatedQuotesCardBodyProps) {
  const recordLabel = useRecordLabel();
  return (
    <RelatedRecordsTable
      module="Quotes"
      filterField={filterField}
      parentId={managerRecord.id}
      columns={columns}
      titleField="Subject"
      recordPath={quoteRecordPath}
      fallbackViewId="all-quotes"
      emptyText={recordLabel("No records found")}
    />
  );
}
