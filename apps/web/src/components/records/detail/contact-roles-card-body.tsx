"use client";

import type { Criteria, FieldValue, ModuleRecordReference, RecordId } from "@crm/core/records";
import { isRestrictedId } from "@crm/core/records/restricted";
import { type ReactNode, useMemo, useState } from "react";
import {
  RelatedListPager,
  useRelatedListPageSize,
} from "@/components/records/detail/related-list-pager";
import { RelatedRecordsListError } from "@/components/records/detail/related-records-list-error";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useModule, useRecordList, useViews } from "@/lib/api/client/hooks";
import { useValueText } from "@/lib/api/client/value-text";
import { UiText } from "@/lib/records/ui-text";

import { PrintedRelatedHeading } from "./printed-related-heading";
import { RelatedColumnHeader, RelatedSortProblem, useRelatedListSort } from "./related-list-sort";

/** For the records that one page names. */
const LIST_PAGE_SIZE = 100;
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
  const roleFields = useModule("Contact_Roles").data?.fields;
  const contactFields = useModule("Contacts").data?.fields;
  const filter = useMemo(() => contactRolesOfDeal(dealId), [dealId]);
  const roles = useRecordList(
    "Contact_Roles",
    {
      ...{ viewId: "all-contact-roles", page, perPage, filters: filter },
      ...(sortField && sortOrder ? { sort: { field: sortField, order: sortOrder } } : {}),
    },
    { enabled: true },
  );
  const contactViews = useViews("Contacts");
  const contactsViewId = useMemo(
    () => contactViews.data?.find((view) => view.isDefault)?.id ?? null,
    [contactViews.data],
  );
  const roleRows = roles.data?.records ?? [];
  const contactFilter = useMemo<Criteria>(
    () => ({
      groupOperator: "or",
      group: [
        ...new Set(
          (roles.data?.records ?? []).flatMap((row) => {
            const contact = reference(row.fields.Contact);
            return contact ? [contact.id] : [];
          }),
        ),
      ].map((id) => ({ field: "id", comparator: "equal", value: id })),
    }),
    [roles.data],
  );
  const hasContacts = "group" in contactFilter && contactFilter.group.length > 0;
  // One batched read for the people on this deal; no per-row requests.
  const contacts = useRecordList(
    "Contacts",
    {
      viewId: contactsViewId ?? "pending",
      page: 1,
      perPage: LIST_PAGE_SIZE,
      filters: contactFilter,
    },
    { enabled: contactsViewId !== null && hasContacts },
  );
  const contactsById = useMemo(
    () => new Map((contacts.data?.records ?? []).map((record) => [record.id, record])),
    [contacts.data],
  );

  if (roles.isLoading || (hasContacts && (contactViews.isLoading || contacts.isLoading))) {
    return (
      <EmptyState>
        <UiText k="records.utilities.loading" />
      </EmptyState>
    );
  }
  if (roles.isError || (hasContacts && (contactViews.isError || contacts.isError))) {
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
            {COLUMNS.map(([key, path]) => {
              const [name, joined] = path.split(".");
              const field = (joined ? contactFields : roleFields)?.find(
                ({ apiName }) => apiName === (joined ?? name),
              );
              return field ? (
                <RelatedColumnHeader
                  key={key}
                  field={{ ...field, apiName: path }}
                  label={t(key)}
                  order={order}
                  className="px-2 py-2 font-semibold text-text-strong"
                />
              ) : (
                <th key={key} className="px-2 py-2 font-semibold text-text-strong">
                  {t(key)}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {roleRows.map((row) => {
            const contactRef = reference(row.fields.Contact);
            const contact = contactRef ? contactsById.get(contactRef.id) : undefined;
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
