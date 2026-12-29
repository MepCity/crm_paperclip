"use client";

import type { RecordData, RecordId } from "@crm/core/records";
import { useRecordLabel } from "@/i18n/record-labels";
import { RelatedRecordsTable } from "./related-records-table";

const MEMBER_ACCOUNT_COLUMNS = ["Account_Name", "Phone", "Website", "Owner"] as const;

export interface AccountMemberAccountsCardBodyProps {
  parentRecord: RecordData;
  orgSlug: string;
  accountRecordPath: (recordId: RecordId) => string;
}

export function AccountMemberAccountsCardBody({
  parentRecord,
  accountRecordPath,
}: AccountMemberAccountsCardBodyProps) {
  const recordLabel = useRecordLabel();
  return (
    <RelatedRecordsTable
      module="Accounts"
      filterField="Parent_Account"
      parentId={parentRecord.id}
      columns={MEMBER_ACCOUNT_COLUMNS}
      titleField="Account_Name"
      recordPath={accountRecordPath}
      fallbackViewId="all-accounts"
      emptyText={recordLabel("No records found")}
    />
  );
}
