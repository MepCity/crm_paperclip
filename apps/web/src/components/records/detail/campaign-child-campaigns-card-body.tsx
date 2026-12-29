"use client";

import type { RecordData, RecordId } from "@crm/core/records";
import { useRecordLabel } from "@/i18n/record-labels";
import { RelatedRecordsTable } from "./related-records-table";

const CHILD_CAMPAIGN_COLUMNS = [
  "Campaign_Name",
  "Type",
  "Status",
  "Start_Date",
  "End_Date",
  "Owner",
] as const;

export interface CampaignChildCampaignsCardBodyProps {
  parentRecord: RecordData;
  campaignRecordPath: (recordId: RecordId) => string;
}

export function CampaignChildCampaignsCardBody({
  parentRecord,
  campaignRecordPath,
}: CampaignChildCampaignsCardBodyProps) {
  const recordLabel = useRecordLabel();
  return (
    <RelatedRecordsTable
      module="Campaigns"
      filterField="Parent_Campaign"
      parentId={parentRecord.id}
      columns={CHILD_CAMPAIGN_COLUMNS}
      titleField="Campaign_Name"
      recordPath={campaignRecordPath}
      fallbackViewId="all-campaigns"
      emptyText={recordLabel("No records found")}
    />
  );
}
