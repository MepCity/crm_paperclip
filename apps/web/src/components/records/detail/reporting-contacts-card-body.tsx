"use client";

import type { Criteria, RecordData, RecordId } from "@crm/core/records";
import { useMemo, useState } from "react";
import { FieldValueView } from "@/components/records/detail/field-value";
import { RelatedListPager } from "@/components/records/detail/related-list-pager";
import { RelatedRecordsListError } from "@/components/records/detail/related-records-list-error";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useRecordLabel } from "@/i18n/record-labels";
import { useModule, useRecordList, useUserNames, useViews } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { recordFormat } from "@/lib/records/record-format";
import { UiText } from "@/lib/records/ui-text";

import { PrintedRelatedHeading } from "./printed-related-heading";
import { useRelatedListColumns } from "./related-list-columns";

const LIST_PAGE_SIZE = 100;
const REPORTING_COLUMNS = ["Full_Name", "Account_Name", "Email", "Phone"];

export interface ReportingContactsCardBodyProps {
  managerRecord: RecordData;
  orgSlug: string;
  recordPath: (recordId: RecordId) => string;
}

function reportingToFilter(manager: RecordData): Criteria | null {
  if (!manager.id) return null;
  return { field: "Reporting_To", comparator: "equal", value: manager.id };
}

export function ReportingContactsCardBody({
  managerRecord,
  recordPath,
}: ReportingContactsCardBodyProps) {
  const adapter = useMetadataDisplayAdapter();
  const t = useUiTranslations();
  const recordLabel = useRecordLabel();
  const orgFormat = useFormat();
  const ownerNames = useUserNames();
  const moduleQuery = useModule("Contacts");
  const viewsQuery = useViews("Contacts");
  const defaultViewId = useMemo(
    () => viewsQuery.data?.find((view) => view.isDefault)?.id ?? null,
    [viewsQuery.data],
  );
  const [page, setPage] = useState(1);
  const reportingFilter = useMemo(() => reportingToFilter(managerRecord), [managerRecord]);
  const listReady = defaultViewId !== null && reportingFilter !== null;
  const listQuery = useMemo(
    () =>
      listReady
        ? {
            viewId: defaultViewId,
            page,
            perPage: LIST_PAGE_SIZE,
            filters: reportingFilter,
          }
        : { viewId: "pending", page, perPage: LIST_PAGE_SIZE },
    [defaultViewId, reportingFilter, listReady, page],
  );
  const list = useRecordList("Contacts", listQuery, { enabled: listReady });
  const { columns, linkById, withColumnControl } = useRelatedListColumns(
    moduleQuery.data,
    REPORTING_COLUMNS,
  );
  const rows = useMemo(() => list.data?.records ?? [], [list.data]);

  if (list.isError || moduleQuery.isError || viewsQuery.isError) {
    return withColumnControl(<RelatedRecordsListError />);
  }

  if (list.isLoading || moduleQuery.isLoading || viewsQuery.isLoading) {
    return withColumnControl(
      <div role="status" data-part="empty" className="py-8 text-center text-md text-text-empty">
        <UiText k="records.utilities.loading" />
      </div>,
    );
  }

  if (rows.length === 0 && page === 1) {
    return withColumnControl(
      <div data-part="empty" className="py-8 text-center text-md text-text-empty">
        {recordLabel("No records found")}
      </div>,
    );
  }

  return withColumnControl(
    <div className="overflow-x-auto">
      <table className="w-full text-md">
        <thead>
          <PrintedRelatedHeading columns={columns.length} />
          <tr className="border-b border-panel-border text-left text-text-muted">
            {columns.map((field) => (
              <th key={field.apiName} className="px-4 py-2 font-semibold">
                {field.apiName === "Full_Name"
                  ? t("records.print.contactName")
                  : adapter.getFieldLabel("Contacts", field)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-panel-border last:border-b-0">
              {columns.map((field) => {
                const value = row.fields[field.apiName] ?? null;
                return (
                  <td key={field.apiName} className="px-4 py-2 text-text">
                    {linkById || field.apiName === "Full_Name" ? (
                      <Link
                        href={recordPath(row.id)}
                        variant="body"
                        className="text-primary hover:underline"
                      >
                        {!linkById && typeof value === "string" ? value : row.id}
                      </Link>
                    ) : (
                      <FieldValueView
                        field={field}
                        value={value}
                        ownerNames={ownerNames}
                        format={recordFormat(orgFormat, row.fields)}
                      />
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <RelatedListPager page={page} moreRecords={list.data?.moreRecords} onPageChange={setPage} />
    </div>,
  );
}
