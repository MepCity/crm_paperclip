"use client";

import type { Criteria, ModuleApiName, RecordData, RecordId } from "@crm/core/records";
import { useMemo, useState } from "react";
import { FieldValueView } from "@/components/records/detail/field-value";
import { RelatedListPager } from "@/components/records/detail/related-list-pager";
import { RelatedRecordsListError } from "@/components/records/detail/related-records-list-error";
import { Link } from "@/components/ui/link";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useRecordLabel } from "@/i18n/record-labels";
import {
  useModule,
  useRecordList,
  useUserNames,
  useUsers,
  useView,
  useViews,
} from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { recordFormat } from "@/lib/records/record-format";
import { UiText } from "@/lib/records/ui-text";

import { PrintedRelatedHeading } from "./printed-related-heading";
import { useRelatedListColumns } from "./related-list-columns";

const LIST_PAGE_SIZE = 100;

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

function casesOfRecord(managerId: RecordId, filterField: string): Criteria {
  return { field: filterField, comparator: "equal", value: managerId };
}

export function RelatedCasesCardBody({
  module = "Cases",
  columns: columnNames = CASES_CARD_COLUMNS,
  lookupDefault = false,
  titleField = "Subject",
  managerRecord,
  filterField,
  caseRecordPath,
}: RelatedCasesCardBodyProps) {
  const fieldLabels = useMetadataDisplayAdapter();
  const recordLabel = useRecordLabel();
  const orgFormat = useFormat();
  const [page, setPage] = useState(1);
  const moduleQuery = useModule(module);
  const viewsQuery = useViews(module);
  const usersQuery = useUsers();
  const defaultViewId = useMemo(
    () => viewsQuery.data?.find((view) => view.isDefault)?.id ?? null,
    [viewsQuery.data],
  );
  const defaultView = useView(module, defaultViewId ?? "");
  const filter = useMemo(
    () => casesOfRecord(managerRecord.id, filterField),
    [managerRecord.id, filterField],
  );
  const listQuery = useMemo(
    () =>
      defaultViewId
        ? { viewId: defaultViewId, page, perPage: LIST_PAGE_SIZE, filters: filter }
        : { viewId: "pending", page, perPage: LIST_PAGE_SIZE },
    [defaultViewId, filter, page],
  );
  const list = useRecordList(module, listQuery, { enabled: defaultViewId !== null });
  const { columns, linkById, withColumnControl } = useRelatedListColumns(
    moduleQuery.data,
    columnNames,
    lookupDefault ? { field: filterField, defaultView: defaultView.data?.columns } : undefined,
    !lookupDefault || (!viewsQuery.isLoading && !defaultView.isLoading),
  );
  const ownerNames = useUserNames();
  const rows = list.data?.records ?? [];

  if (
    list.isLoading ||
    moduleQuery.isLoading ||
    viewsQuery.isLoading ||
    defaultView.isLoading ||
    usersQuery.isLoading
  ) {
    return withColumnControl(
      <div data-part="empty" className="py-8 text-center text-md text-text-empty">
        <UiText k="records.utilities.loading" />
      </div>,
    );
  }

  if (
    list.isError ||
    moduleQuery.isError ||
    viewsQuery.isError ||
    defaultView.isError ||
    usersQuery.isError
  ) {
    return withColumnControl(<RelatedRecordsListError />);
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
              <th key={field.apiName} className="px-2 py-2 font-semibold">
                {fieldLabels.getFieldLabel(module, field)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-panel-border last:border-b-0">
              {columns.map((field) => {
                const value = row.fields[field.apiName] ?? null;
                if (linkById || field.apiName === titleField) {
                  return (
                    <td key={field.apiName} className="px-2 py-2">
                      <Link
                        href={caseRecordPath(row.id)}
                        variant="body"
                        className="text-primary hover:underline"
                      >
                        {!linkById && typeof value === "string" ? value : row.id}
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
    </div>,
  );
}
