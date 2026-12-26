"use client";

import type { Criteria, RecordData, RecordId } from "@crm/core/records";
import { useMemo, useState } from "react";
import { FieldValueView } from "@/components/records/detail/field-value";
import { RelatedListPager } from "@/components/records/detail/related-list-pager";
import { RelatedRecordsListError } from "@/components/records/detail/related-records-list-error";
import { Link } from "@/components/ui/link";
import { useRecordLabel } from "@/i18n/record-labels";
import { useModule, useRecordList, useUserNames, useUsers, useViews } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { recordFormat } from "@/lib/records/record-format";
import { UiText } from "@/lib/records/ui-text";

import { PrintedRelatedHeading } from "./printed-related-heading";

const LIST_PAGE_SIZE = 100;
const MEMBER_ACCOUNT_COLUMNS = ["Account_Name", "Phone", "Website", "Owner"] as const;

export interface AccountMemberAccountsCardBodyProps {
  parentRecord: RecordData;
  orgSlug: string;
  accountRecordPath: (recordId: RecordId) => string;
}

function memberAccountsFilter(parentId: RecordId): Criteria {
  return { field: "Parent_Account", comparator: "equal", value: parentId };
}

export function AccountMemberAccountsCardBody({
  parentRecord,
  accountRecordPath,
}: AccountMemberAccountsCardBodyProps) {
  const recordLabel = useRecordLabel();
  const orgFormat = useFormat();
  const moduleQuery = useModule("Accounts");
  const viewsQuery = useViews("Accounts");
  const usersQuery = useUsers();
  const defaultViewId = useMemo(
    () => viewsQuery.data?.find((view) => view.isDefault)?.id ?? "all-accounts",
    [viewsQuery.data],
  );
  const [page, setPage] = useState(1);
  const filter = useMemo(() => memberAccountsFilter(parentRecord.id), [parentRecord.id]);
  const listQuery = useMemo(
    () => ({ viewId: defaultViewId, page, perPage: LIST_PAGE_SIZE, filters: filter }),
    [defaultViewId, filter, page],
  );
  const list = useRecordList("Accounts", listQuery, { enabled: Boolean(defaultViewId) });
  const fieldsByName = useMemo(
    () => new Map((moduleQuery.data?.fields ?? []).map((field) => [field.apiName, field])),
    [moduleQuery.data?.fields],
  );
  const ownerNames = useUserNames();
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

  const columns = MEMBER_ACCOUNT_COLUMNS.map((apiName) => fieldsByName.get(apiName)).filter(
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
                {field.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-panel-border last:border-b-0">
              {columns.map((field) => {
                const value = row.fields[field.apiName] ?? null;
                if (field.apiName === "Account_Name") {
                  return (
                    <td key={field.apiName} className="px-2 py-2">
                      <Link
                        href={accountRecordPath(row.id)}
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
