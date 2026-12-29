"use client";

import type { RecordData, RecordId } from "@crm/core/records";
import { useRecordLabel } from "@/i18n/record-labels";
import { RelatedRecordsTable } from "./related-records-table";

const INVOICES_CARD_COLUMNS = [
  "Subject",
  "Status",
  "Invoice_Date",
  "Grand_Total",
  "Account_Name",
  "Owner",
] as const;

export interface RelatedInvoicesCardBodyProps {
  managerRecord: RecordData;
  filterField?: string;
  columns?: readonly string[];
  invoiceRecordPath: (recordId: RecordId) => string;
}

export function RelatedInvoicesCardBody({
  managerRecord,
  filterField = "Invoiced_Items.Product_Name",
  columns = INVOICES_CARD_COLUMNS,
  invoiceRecordPath,
}: RelatedInvoicesCardBodyProps) {
  const recordLabel = useRecordLabel();
  return (
    <RelatedRecordsTable
      module="Invoices"
      filterField={filterField}
      parentId={managerRecord.id}
      columns={columns}
      titleField="Subject"
      recordPath={invoiceRecordPath}
      fallbackViewId="all-invoices"
      emptyText={recordLabel("No records found")}
    />
  );
}
