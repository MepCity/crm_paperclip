"use client";

import type { RecordData, RecordId } from "@crm/core/records";
import { useUiTranslations } from "@/i18n/client-provider";
import { RelatedRecordsTable } from "./related-records-table";

export interface RelatedDealsCardBodyProps {
  managerRecord: RecordData;
  /** Lookup field on Deals that points back to the record owning this card. */
  filterField: string;
  dealRecordPath: (recordId: RecordId) => string;
}

export function RelatedDealsCardBody({
  managerRecord,
  filterField,
  dealRecordPath,
}: RelatedDealsCardBodyProps) {
  const t = useUiTranslations();
  return (
    <RelatedRecordsTable
      module="Deals"
      filterField={filterField}
      parentId={managerRecord.id}
      titleField="Deal_Name"
      recordPath={dealRecordPath}
      emptyText={t("records.chrome.noRecords")}
    />
  );
}
