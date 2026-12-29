"use client";

import type { RecordData, RecordId } from "@crm/core/records";
import { useUiTranslations } from "@/i18n/client-provider";
import { useRecordLabel } from "@/i18n/record-labels";
import { RelatedRecordsTable } from "./related-records-table";

const REPORTING_COLUMNS = ["Full_Name", "Account_Name", "Email", "Phone"] as const;

export interface ReportingContactsCardBodyProps {
  managerRecord: RecordData;
  orgSlug: string;
  recordPath: (recordId: RecordId) => string;
}

export function ReportingContactsCardBody({
  managerRecord,
  recordPath,
}: ReportingContactsCardBodyProps) {
  const t = useUiTranslations();
  const recordLabel = useRecordLabel();
  return (
    <RelatedRecordsTable
      module="Contacts"
      filterField="Reporting_To"
      parentId={managerRecord.id}
      columns={REPORTING_COLUMNS}
      titleField="Full_Name"
      recordPath={recordPath}
      emptyText={recordLabel("No records found")}
      headerLabel={({ apiName }) =>
        apiName === "Full_Name" ? t("records.print.contactName") : undefined
      }
      cellPadding="px-4 py-2"
    />
  );
}
