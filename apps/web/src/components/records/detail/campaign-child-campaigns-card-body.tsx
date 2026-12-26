"use client";

import type { Criteria, RecordData, RecordId } from "@crm/core/records";
import { useMemo, useState } from "react";
import { FieldValueView } from "@/components/records/detail/field-value";
import { RelatedListPager } from "@/components/records/detail/related-list-pager";
import { RelatedRecordsListError } from "@/components/records/detail/related-records-list-error";
import { Link } from "@/components/ui/link";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useRecordLabel } from "@/i18n/record-labels";
import { useModule, useRecordList, useUserNames, useUsers, useViews } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { recordFormat } from "@/lib/records/record-format";
import { UiText } from "@/lib/records/ui-text";

import { PrintedRelatedHeading } from "./printed-related-heading";

const LIST_PAGE_SIZE = 100;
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

function childCampaignsFilter(parentId: RecordId): Criteria {
  return { field: "Parent_Campaign", comparator: "equal", value: parentId };
}

export function CampaignChildCampaignsCardBody({
  parentRecord,
  campaignRecordPath,
}: CampaignChildCampaignsCardBodyProps) {
  const recordLabel = useRecordLabel();
  const orgFormat = useFormat();
  const moduleQuery = useModule("Campaigns");
  const viewsQuery = useViews("Campaigns");
  const usersQuery = useUsers();
  const defaultViewId = useMemo(
    () => viewsQuery.data?.find((view) => view.isDefault)?.id ?? "all-campaigns",
    [viewsQuery.data],
  );
  const [page, setPage] = useState(1);
  const filter = useMemo(() => childCampaignsFilter(parentRecord.id), [parentRecord.id]);
  const listQuery = useMemo(
    () => ({ viewId: defaultViewId, page, perPage: LIST_PAGE_SIZE, filters: filter }),
    [defaultViewId, filter, page],
  );
  const list = useRecordList("Campaigns", listQuery, { enabled: Boolean(defaultViewId) });
  const fieldsByName = useMemo(
    () => new Map((moduleQuery.data?.fields ?? []).map((field) => [field.apiName, field])),
    [moduleQuery.data?.fields],
  );
  const ownerNames = useUserNames();
  const display = useMetadataDisplayAdapter();
  const rows = list.data?.records ?? [];

  if (list.isLoading || moduleQuery.isLoading || viewsQuery.isLoading || usersQuery.isLoading) {
    return (
      <div data-part="empty" className="py-8 text-center text-md text-text-empty">
        <UiText k="records.utilities.loading" />
      </div>
    );
  }

  if (list.isError || moduleQuery.isError || viewsQuery.isError) {
    return <RelatedRecordsListError />;
  }

  if (rows.length === 0 && page === 1) {
    return (
      <div data-part="empty" className="py-8 text-center text-md text-text-empty">
        {recordLabel("No records found")}
      </div>
    );
  }

  const columns = CHILD_CAMPAIGN_COLUMNS.map((apiName) => fieldsByName.get(apiName)).filter(
    (field): field is NonNullable<typeof field> => field !== undefined,
  );

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-md">
        <thead>
          <PrintedRelatedHeading columns={columns.length} />
          <tr className="border-b border-panel-border text-left text-text-muted">
            {columns.map((field) => (
              <th key={field.apiName} className="px-2 py-2 font-semibold">
                {display.getFieldLabel("Campaigns", field)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-panel-border last:border-b-0">
              {columns.map((field) => {
                const value = row.fields[field.apiName] ?? null;
                if (field.apiName === "Campaign_Name") {
                  return (
                    <td key={field.apiName} className="px-2 py-2">
                      <Link
                        href={campaignRecordPath(row.id)}
                        variant="body"
                        className="text-primary hover:underline"
                      >
                        {typeof value === "string" ? value : row.id}
                      </Link>
                    </td>
                  );
                }
                return (
                  <td key={field.apiName} className="px-2 py-2 text-text">
                    <FieldValueView
                      field={field}
                      value={value}
                      ownerNames={ownerNames}
                      format={recordFormat(orgFormat, row.fields)}
                    />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <RelatedListPager page={page} moreRecords={list.data?.moreRecords} onPageChange={setPage} />
    </div>
  );
}
