"use client";

import type { Criteria, FieldValue, ModuleRecordReference, RecordId } from "@crm/core/records";
import { isRestrictedId } from "@crm/core/records/restricted";
import { type ReactNode, useMemo, useState } from "react";
import { useReportListedCount } from "@/components/records/detail/related-counts";
import {
  RelatedListPager,
  useRelatedListPageSize,
} from "@/components/records/detail/related-list-pager";
import { RelatedRecordsListError } from "@/components/records/detail/related-records-list-error";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useRecordList, useRecordsByIds } from "@/lib/api/client/hooks";
import { useValueText } from "@/lib/api/client/value-text";
import { UiText } from "@/lib/records/ui-text";

import { PrintedRelatedHeading } from "./printed-related-heading";
import { RelatedSortProblem, useRelatedListSort } from "./related-list-sort";
import { RelatedPathHeader } from "./related-path-header";

/** The headings, and what each is sorted by: a field of the role or one of its contact. */
const COLUMNS = [
  ["records.print.contactName", "Contact"],
  ["records.print.accountName", "Contact.Account_Name"],
  ["recordUi.common.phone", "Contact.Phone"],
  ["recordUi.common.email", "Contact.Email"],
  ["recordUi.detail.roleName", "Contact_Role"],
] as const;

export interface ContactRolesCardBodyProps {
  dealId: RecordId;
  contactPath: (recordId: RecordId) => string;
  accountPath: (recordId: RecordId) => string;
}

export function contactRolesOfDeal(dealId: RecordId): Criteria {
  return { field: "Deal", comparator: "equal", value: dealId };
}

function reference(value: FieldValue | undefined): ModuleRecordReference | null {
  return typeof value === "object" && value !== null && "id" in value && "module" in value
    ? (value as ModuleRecordReference)
    : null;
}

function text(value: FieldValue | undefined): string {
  return typeof value === "string" ? value : "";
}

function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div data-part="empty" className="py-8 text-center text-md text-text-empty">
      {children}
    </div>
  );
}

export function ContactRolesCardBody({
  dealId,
  contactPath,
  accountPath,
}: ContactRolesCardBodyProps) {
  const t = useUiTranslations();
  const roleText = useValueText("Contact_Roles");
  const [page, setPage] = useState(1);
  const perPage = useRelatedListPageSize();
  const order = useRelatedListSort("Contact_Roles", () => setPage(1));
  const { field: sortField, order: sortOrder } = order.sort ?? {};
  const filter = useMemo(() => contactRolesOfDeal(dealId), [dealId]);
  const roles = useRecordList(
    "Contact_Roles",
    {
      ...{ viewId: "all-contact-roles", page, perPage, filters: filter },
      ...(sortField && sortOrder ? { sort: { field: sortField, order: sortOrder } } : {}),
    },
    { enabled: true },
  );
  order.check(roles.error);
  const roleRows = roles.data?.records ?? [];
  // One batched read for the people on this deal; no per-row requests.
  const contacts = useRecordsByIds(
    "Contacts",
    roleRows.flatMap((row) => reference(row.fields.Contact)?.id ?? []),
  );

  useReportListedCount(page, roles, contacts);

  if (roles.isLoading || contacts.isLoading) {
    return (
      <EmptyState>
        <UiText k="records.utilities.loading" />
      </EmptyState>
    );
  }
  if (roles.isError || contacts.isError) {
    return <RelatedRecordsListError />;
  }
  if (roleRows.length === 0 && page === 1)
    return (
      <EmptyState>
        <UiText k="records.chrome.noRecords" />
      </EmptyState>
    );

  return (
    <div className="overflow-x-auto py-2">
      <table className="w-full text-left text-md">
        <thead>
          <PrintedRelatedHeading columns={5} />
          <tr className="border-b border-panel-border text-text-muted">
            {COLUMNS.map(([key, path]) => (
              <RelatedPathHeader
                key={key}
                module="Contact_Roles"
                path={path}
                label={t(key)}
                order={order}
                className="px-2 py-2 font-semibold text-text-strong"
              />
            ))}
          </tr>
        </thead>
        <tbody>
          {roleRows.map((row) => {
            const contactRef = reference(row.fields.Contact);
            const contact = contactRef ? contacts.byId.get(contactRef.id) : undefined;
            const account = reference(contact?.fields.Account_Name);
            const contactName = text(contact?.fields.Full_Name) || contactRef?.name || "";
            return (
              <tr key={row.id} className="border-b border-panel-border last:border-b-0">
                <td className="whitespace-nowrap px-2 py-2">
                  {isRestrictedId(contactRef?.id) ? (
                    contactName
                  ) : contactRef ? (
                    <Link
                      href={contactPath(contactRef.id)}
                      variant="body"
                      className="text-primary hover:underline"
                    >
                      {contactName || contactRef.id}
                    </Link>
                  ) : null}
                </td>
                <td className="whitespace-nowrap px-2 py-2">
                  {isRestrictedId(account?.id) ? (
                    account?.name
                  ) : account ? (
                    <Link
                      href={accountPath(account.id)}
                      variant="body"
                      className="text-primary hover:underline"
                    >
                      {account.name ?? account.id}
                    </Link>
                  ) : null}
                </td>
                <td className="whitespace-nowrap px-2 py-2 text-text">
                  {text(contact?.fields.Phone)}
                </td>
                <td className="whitespace-nowrap px-2 py-2 text-text">
                  {text(contact?.fields.Email)}
                </td>
                <td className="whitespace-nowrap px-2 py-2 text-text">
                  {roleText("Contact_Role", row.fields.Contact_Role)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <RelatedSortProblem order={order} />
      <RelatedListPager
        page={page}
        loading={roles.isPlaceholderData}
        count={roleRows.length}
        moreRecords={roles.data?.moreRecords}
        onPageChange={setPage}
      />
    </div>
  );
}
