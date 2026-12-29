"use client";

import type { ModuleApiName, RecordData, RecordId } from "@crm/core/records";
import { useRecordLabel } from "@/i18n/record-labels";
import { RelatedRecordsTable } from "./related-records-table";

/** Provisional rule (MEP-900): the filled card was not observed. */
const CASES_CARD_COLUMNS = ["Subject", "Case_Number", "Status", "Priority", "Owner"] as const;

export interface RelatedCasesCardBodyProps {
  /** Other modules use the same table with their own columns and title. */
  module?: ModuleApiName;
  columns?: readonly string[];
  lookupDefault?: boolean;
  titleField?: string;
  managerRecord: RecordData;
  /** Lookup field on Cases that points back to the record owning this card. */
  filterField: string;
  caseRecordPath: (recordId: RecordId) => string;
}

export function RelatedCasesCardBody({
  module = "Cases",
  columns = CASES_CARD_COLUMNS,
  lookupDefault,
  titleField = "Subject",
  managerRecord,
  filterField,
  caseRecordPath,
}: RelatedCasesCardBodyProps) {
  const recordLabel = useRecordLabel();
  return (
    <RelatedRecordsTable
      module={module}
      filterField={filterField}
      parentId={managerRecord.id}
      columns={columns}
      lookupDefault={lookupDefault}
      titleField={titleField}
      recordPath={caseRecordPath}
      emptyText={recordLabel("No records found")}
    />
  );
}
