"use client";

import type { RecordData, RecordId } from "@crm/core/records";
import { useUiTranslations } from "@/i18n/client-provider";
import { useRecordLabel } from "@/i18n/record-labels";
import { RelatedRecordsTable } from "./related-records-table";

const CONTACTS_TABLE_FIELDS = ["Full_Name", "Email", "Phone", "Mobile", "Fax", "Owner"] as const;

export interface AccountContactsCardBodyProps {
  accountRecord: RecordData;
  contactRecordPath: (recordId: RecordId) => string;
}

export function AccountContactsCardBody({
  accountRecord,
  contactRecordPath,
}: AccountContactsCardBodyProps) {
  const t = useUiTranslations();
  const recordLabel = useRecordLabel();
  return (
    <RelatedRecordsTable
      module="Contacts"
      filterField="Account_Name"
      parentId={accountRecord.id}
      columns={CONTACTS_TABLE_FIELDS}
      titleField="Full_Name"
      recordPath={contactRecordPath}
      emptyText={recordLabel("No records found")}
      headerLabel={({ apiName }) =>
        apiName === "Full_Name" ? t("records.print.contactName") : undefined
      }
    />
  );
}
