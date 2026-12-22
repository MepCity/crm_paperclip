"use client";

import type { Criteria, RecordData, RecordId } from "@crm/core/records";
import { useMemo, useState } from "react";
import { FieldValueView } from "@/components/records/detail/field-value";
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

const LIST_PAGE_SIZE = 100;

/** Provisional rule (MEP-900): the filled card was not observed. */
const CASES_CARD_COLUMNS = ["Subject", "Case_Number", "Status", "Priority", "Owner"] as const;

export interface RelatedCasesCardBodyProps {
  /** Solutions lists use the same table over their own module, columns and title. */
  module?: "Cases" | "Solutions";
  columns?: readonly string[];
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
  const fieldsByName = useMemo(
    () => new Map((moduleQuery.data?.fields ?? []).map((field) => [field.apiName, field])),
    [moduleQuery.data?.fields],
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
    return (
      <div data-part="empty" className="py-8 text-center text-md text-text-empty">
        <UiText k="records.utilities.loading" />
      </div>
    );
  }

  if (
    list.isError ||
    moduleQuery.isError ||
    viewsQuery.isError ||
    defaultView.isError ||
    usersQuery.isError
  ) {
    return <RelatedRecordsListError />;
  }

  if (rows.length === 0 && page === 1) {
    return (
      <div data-part="empty" className="py-8 text-center text-md text-text-empty">
        {recordLabel("No records found")}
      </div>
    );
  }

  const columns = columnNames
    .map((apiName) => fieldsByName.get(apiName))
    .filter((field): field is NonNullable<typeof field> => field !== undefined);

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-md">
        <thead>
          <tr className="border-b border-panel-border text-left text-text-muted">
            {columns.map((field) => (
              <th key={field.apiName} className="px-2 py-2 font-semibold">
                {fieldLabels.getFieldLabel("Cases", field)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-panel-border last:border-b-0">
              {columns.map((field) => {
                const value = row.fields[field.apiName] ?? null;
                if (field.apiName === titleField) {
                  return (
                    <td key={field.apiName} className="px-2 py-2">
                      <Link
                        href={caseRecordPath(row.id)}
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
      {page > 1 || list.data?.moreRecords ? (
        <div data-part="pager" className="flex justify-end gap-3 px-2 py-2 text-md">
          <button
            type="button"
            className="text-primary hover:underline disabled:text-text-muted disabled:no-underline"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            <UiText k="records.list.previous" />
          </button>
          <button
            type="button"
            className="text-primary hover:underline disabled:text-text-muted disabled:no-underline"
            disabled={!list.data?.moreRecords}
            onClick={() => setPage(page + 1)}
          >
            <UiText k="records.list.next" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
