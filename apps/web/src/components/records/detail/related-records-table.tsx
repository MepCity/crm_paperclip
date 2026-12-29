"use client";

import type {
  Criteria,
  FieldDefinition,
  FieldValue,
  ModuleApiName,
  RecordData,
  RecordId,
} from "@crm/core/records";
import { type ReactNode, useMemo, useState } from "react";
import { FieldValueView } from "@/components/records/detail/field-value";
import {
  RelatedListPager,
  useRelatedListPageSize,
} from "@/components/records/detail/related-list-pager";
import { RelatedRecordsListError } from "@/components/records/detail/related-records-list-error";
import { Link } from "@/components/ui/link";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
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
import { RelatedColumnHeader, RelatedSortProblem, useRelatedListSort } from "./related-list-sort";

const NO_COLUMNS: readonly string[] = [];

export interface RelatedRecordsTableProps {
  /** The module of the listed records. */
  module: ModuleApiName;
  /** Field of the listed module that names the open record. */
  filterField: string;
  /** The open record; without an ID nothing is asked for. */
  parentId: RecordId;
  /** Without them the columns of the default view. */
  columns?: readonly string[];
  /** The columns of a list that a lookup field makes, instead of `columns`. */
  lookupDefault?: boolean;
  /** The column that opens the record. */
  titleField: string;
  recordPath: (recordId: RecordId) => string;
  /** Asked for as long as no default view is known. */
  fallbackViewId?: string;
  emptyText: string;
  /** Another word than the label of the field. */
  headerLabel?: (field: FieldDefinition) => string | undefined;
  /** Another cell than the usual one; undefined keeps that. */
  renderCell?: (field: FieldDefinition, value: FieldValue, row: RecordData) => ReactNode;
  cellPadding?: string;
}

/** The table of every related list whose records name the open one in a lookup field. */
export function RelatedRecordsTable({
  module,
  filterField,
  parentId,
  columns: columnNames,
  lookupDefault = false,
  titleField,
  recordPath,
  fallbackViewId,
  emptyText,
  headerLabel,
  renderCell,
  cellPadding = "px-2 py-2",
}: RelatedRecordsTableProps) {
  const adapter = useMetadataDisplayAdapter();
  const orgFormat = useFormat();
  const [page, setPage] = useState(1);
  const perPage = useRelatedListPageSize();
  const moduleQuery = useModule(module);
  const viewsQuery = useViews(module);
  const usersQuery = useUsers();
  const defaultViewId = viewsQuery.data?.find((view) => view.isDefault)?.id;
  const viewId = defaultViewId ?? fallbackViewId;
  const followsView = lookupDefault || !columnNames;
  const defaultView = useView(module, (followsView && defaultViewId) || "");
  const order = useRelatedListSort(module, () => setPage(1));
  const { field: sortField, order: sortOrder } = order.sort ?? {};
  const listQuery = useMemo(() => {
    const filters: Criteria = { field: filterField, comparator: "equal", value: parentId };
    return {
      viewId: viewId ?? "pending",
      page,
      perPage,
      ...(viewId && parentId ? { filters } : {}),
      ...(sortField && sortOrder ? { sort: { field: sortField, order: sortOrder } } : {}),
    };
  }, [filterField, page, parentId, perPage, sortField, sortOrder, viewId]);
  const list = useRecordList(module, listQuery, { enabled: Boolean(viewId && parentId) });
  const { columns, linkById, withColumnControl } = useRelatedListColumns(
    moduleQuery.data,
    columnNames ?? defaultView.data?.columns ?? NO_COLUMNS,
    lookupDefault ? { field: filterField, defaultView: defaultView.data?.columns } : undefined,
    !followsView || (!viewsQuery.isLoading && !defaultView.isLoading),
  );
  const ownerNames = useUserNames();
  const rows = list.data?.records ?? [];

  if (
    list.isError ||
    moduleQuery.isError ||
    viewsQuery.isError ||
    (followsView && defaultView.isError)
  )
    return withColumnControl(<RelatedRecordsListError />);

  if (
    list.isLoading ||
    moduleQuery.isLoading ||
    viewsQuery.isLoading ||
    (followsView && defaultView.isLoading) ||
    usersQuery.isLoading
  )
    return withColumnControl(
      <div role="status" data-part="empty" className="py-8 text-center text-md text-text-empty">
        <UiText k="records.utilities.loading" />
      </div>,
    );

  if (rows.length === 0 && page === 1)
    return withColumnControl(
      <div data-part="empty" className="py-8 text-center text-md text-text-empty">
        {emptyText}
      </div>,
    );

  return withColumnControl(
    <>
      <div className="overflow-x-auto">
        <table className="w-full text-md">
          <thead>
            <PrintedRelatedHeading columns={columns.length} />
            <tr className="border-b border-panel-border text-left text-text-muted">
              {columns.map((field) => (
                <RelatedColumnHeader
                  key={field.apiName}
                  field={field}
                  label={headerLabel?.(field) ?? adapter.getFieldLabel(module, field)}
                  order={order}
                  sortable={!linkById}
                  className={`${cellPadding} font-semibold`}
                />
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-panel-border last:border-b-0">
                {columns.map((field) => {
                  const value = row.fields[field.apiName] ?? null;
                  return (
                    <td key={field.apiName} className={`${cellPadding} text-text`}>
                      {linkById || field.apiName === titleField ? (
                        <Link
                          href={recordPath(row.id)}
                          variant="body"
                          className="text-primary hover:underline"
                        >
                          {!linkById && typeof value === "string" ? value : row.id}
                        </Link>
                      ) : (
                        (renderCell?.(field, value, row) ?? (
                          <FieldValueView
                            field={field}
                            value={value}
                            ownerNames={ownerNames}
                            format={recordFormat(orgFormat, row.fields)}
                          />
                        ))
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <RelatedSortProblem order={order} />
      <RelatedListPager
        page={page}
        count={rows.length}
        moreRecords={list.data?.moreRecords}
        onPageChange={setPage}
      />
    </>,
  );
}
