"use client";

import type { RecordData, RecordId } from "@crm/core/records";
import { MailAddress } from "@/components/records/masked-values";
import { PhoneCallButton } from "@/components/records/phone-call-button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useRecordLabel } from "@/i18n/record-labels";
import { RelatedRecordsTable } from "./related-records-table";

const CONTACTS_TABLE_FIELDS = ["Full_Name", "Email", "Phone", "Mobile", "Fax", "Owner"] as const;

export interface AccountContactsCardBodyProps {
  accountRecord: RecordData;
  orgSlug: string;
  contactRecordPath: (recordId: RecordId) => string;
}

export function AccountContactsCardBody({
  accountRecord,
  orgSlug,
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
      renderCell={({ apiName }, value, row) => {
        if (typeof value !== "string" || !value) return undefined;
        if (apiName === "Email")
          return <MailAddress address={value} className="text-primary hover:underline" />;
        if (apiName === "Phone")
          return (
            <span className="inline-flex items-center gap-1">
              <span>{value}</span>
              <PhoneCallButton module="Contacts" record={row} orgSlug={orgSlug} />
            </span>
          );
        return undefined;
      }}
    />
  );
}
