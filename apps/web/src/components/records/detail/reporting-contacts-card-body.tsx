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

const LIST_PAGE_SIZE = 100;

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
  const columnApiNames = useMemo(() => {
    const fromView = ["Full_Name", "Account_Name", "Email", "Phone"];
    const withoutName = fromView.filter((name) => name !== "Full_Name");
    return { name: "Full_Name", extras: withoutName.slice(0, 3) };
  }, []);

  const rows = useMemo(() => list.data?.records ?? [], [list.data]);

  const fieldsByName = useMemo(
    () => new Map((moduleQuery.data?.fields ?? []).map((field) => [field.apiName, field])),
    [moduleQuery.data?.fields],
  );

  if (list.isError || moduleQuery.isError || viewsQuery.isError) {
    return <RelatedRecordsListError />;
  }

  if (list.isLoading || moduleQuery.isLoading || viewsQuery.isLoading) {
    return (
      <div role="status" data-part="empty" className="py-8 text-center text-md text-text-empty">
        <UiText k="records.utilities.loading" />
      </div>
    );
  }

  if (rows.length === 0 && page === 1) {
    return (
      <div data-part="empty" className="py-8 text-center text-md text-text-empty">
        {recordLabel("No records found")}
      </div>
    );
  }

  const nameField = fieldsByName.get(columnApiNames.name);
  const extraFields = columnApiNames.extras
    .map((apiName: string) => fieldsByName.get(apiName))
    .filter((field): field is NonNullable<typeof field> => field !== undefined);

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-md">
        <thead>
          <PrintedRelatedHeading columns={extraFields.length + 1} />
          <tr className="border-b border-panel-border text-left text-text-muted">
            <th className="px-4 py-2 font-semibold">
              {nameField?.apiName === "Full_Name"
                ? t("records.print.contactName")
                : nameField
                  ? adapter.getFieldLabel("Contacts", nameField)
                  : t("records.utilities.name")}
            </th>
            {extraFields.map((field) => (
              <th key={field.apiName} className="px-4 py-2 font-semibold">
                {field.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-panel-border last:border-b-0">
              <td className="px-4 py-2">
                <Link
                  href={recordPath(row.id)}
                  variant="body"
                  className="text-primary hover:underline"
                >
                  {typeof row.fields.Full_Name === "string" ? row.fields.Full_Name : row.id}
                </Link>
              </td>
              {extraFields.map((field) => (
                <td key={field.apiName} className="px-4 py-2 text-text">
                  <FieldValueView
                    field={field}
                    value={row.fields[field.apiName] ?? null}
                    ownerNames={ownerNames}
                    format={recordFormat(orgFormat, row.fields)}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <RelatedListPager page={page} moreRecords={list.data?.moreRecords} onPageChange={setPage} />
    </div>
  );
}
