"use client";

import {
  type Criteria,
  HISTORY_HOURS,
  HISTORY_MOVED_TO,
  type RecordData,
  type RecordId,
  STAGE_HISTORY_COLUMNS,
} from "@crm/core/records";
import { useMemo, useState } from "react";
import { FieldValueView } from "@/components/records/detail/field-value";
import { useReportListedCount } from "@/components/records/detail/related-counts";
import {
  RelatedListPager,
  useRelatedListPageSize,
} from "@/components/records/detail/related-list-pager";
import { RelatedRecordsListError } from "@/components/records/detail/related-records-list-error";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useRecordLabel } from "@/i18n/record-labels";
import {
  useModule,
  useRecord,
  useRecordList,
  useUserNames,
  useView,
  useViews,
} from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { recordFormat } from "@/lib/records/record-format";
import { UiText } from "@/lib/records/ui-text";

import { PrintedRelatedHeading } from "./printed-related-heading";
import { RelatedColumnHeader, RelatedSortProblem, useRelatedListSort } from "./related-list-sort";

export interface DealStageHistoryCardBodyProps {
  dealId: RecordId;
}

export function DealStageHistoryCardBody({ dealId }: DealStageHistoryCardBodyProps) {
  const deal = useRecord("Deals", dealId);
  return (
    <PicklistHistoryCardBody
      module="DealHistory"
      parentModule="Deals"
      parentField="Potential_Name"
      parentId={dealId}
      parentFields={deal.data?.fields}
    />
  );
}

export function PicklistHistoryCardBody({
  module,
  parentModule,
  parentField,
  parentId,
  parentFields,
}: {
  module: string;
  parentModule: string;
  parentField: string;
  parentId: RecordId;
  parentFields?: RecordData["fields"];
}) {
  const stage = module === "DealHistory";
  const t = useUiTranslations();
  const fieldLabels = useMetadataDisplayAdapter();
  const recordLabel = useRecordLabel();
  const orgFormat = useFormat();
  const moduleQuery = useModule(module);
  const viewsQuery = useViews(module);
  const view = viewsQuery.data?.find((candidate) => candidate.isDefault);
  const defaultViewId = view?.id ?? (stage ? "all-deal-history" : "all-picklist-history");
  // Its headings are marked with the order that the list has by itself.
  const ownOrder = useView(module, defaultViewId, { enabled: !stage && Boolean(view) }).data?.sort;
  const [page, setPage] = useState(1);
  const perPage = useRelatedListPageSize();
  const order = useRelatedListSort(module, () => setPage(1), ownOrder);
  const { field: sortField, order: sortOrder } = order.sort ?? {};
  const filter = useMemo<Criteria>(
    () => ({ field: parentField, comparator: "equal", value: parentId }),
    [parentField, parentId],
  );
  const listQuery = useMemo(
    () => ({
      viewId: defaultViewId,
      page,
      perPage,
      filters: filter,
      ...(sortField && sortOrder ? { sort: { field: sortField, order: sortOrder } } : {}),
    }),
    [defaultViewId, filter, page, perPage, sortField, sortOrder],
  );
  const list = useRecordList(module, listQuery, {
    enabled: viewsQuery.isSuccess || viewsQuery.isError,
  });
  order.check(list.error);
  useReportListedCount(page, list, moduleQuery, viewsQuery);
  const fieldsByName = useMemo(
    () => new Map((moduleQuery.data?.fields ?? []).map((field) => [field.apiName, field])),
    [moduleQuery.data?.fields],
  );
  const ownerNames = useUserNames();
  const rows = list.data?.records ?? [];

  if (list.isLoading || moduleQuery.isLoading || viewsQuery.isLoading) {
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

  const history = moduleQuery.data?.picklistHistory;
  const columns = (history?.columns ?? (stage ? STAGE_HISTORY_COLUMNS : []))
    .map((apiName) => fieldsByName.get(apiName))
    .filter((field): field is NonNullable<typeof field> => field !== undefined);

  return (
    <div className="overflow-x-auto py-2">
      <table className="w-full text-left text-md">
        <thead>
          <PrintedRelatedHeading columns={columns.length} />
          <tr className="border-b border-panel-border text-text-muted">
            {columns.map((field) => (
              <RelatedColumnHeader
                key={field.apiName}
                field={field}
                label={fieldLabels.getFieldLabel(stage ? "Stage_History" : parentModule, field)}
                order={order}
                // The reference CRM offers no order on the stage history of a deal.
                sortable={!stage}
                className="px-2 py-2 font-semibold text-text-strong"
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
                  <td key={field.apiName} className="whitespace-nowrap px-2 py-2 text-text">
                    {!stage &&
                    value === null &&
                    ((field.apiName === history?.valueField && field.dataType === "picklist") ||
                      (field.apiName === HISTORY_MOVED_TO && row.fields[HISTORY_HOURS] != null)) ? (
                      t("records.form.multiselectNone")
                    ) : (
                      <FieldValueView
                        field={stage ? field : fieldLabels.adaptField(parentModule, field)}
                        value={value}
                        format={recordFormat(orgFormat, stage ? parentFields : row.fields)}
                        ownerNames={ownerNames}
                      />
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <RelatedSortProblem order={order} />
      <RelatedListPager
        page={page}
        loading={list.isPlaceholderData}
        count={rows.length}
        moreRecords={list.data?.moreRecords}
        onPageChange={setPage}
      />
    </div>
  );
}
