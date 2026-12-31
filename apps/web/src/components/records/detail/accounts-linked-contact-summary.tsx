"use client";

import type { Criteria, RecordData, RecordId } from "@crm/core/records";
import { isSortable } from "@crm/core/records/sortable";
import { useMemo, useState } from "react";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useModulePermission } from "@/lib/access";
import {
  useAllRecordPages,
  useModule,
  useRecordCount,
  useRecordList,
  useViews,
} from "@/lib/api/client/hooks";
import { ContactLines } from "./contact-lines";

const PAGE_SIZE = 10;
const ALL_PAGE_SIZE = 100;
const OLDEST_FIRST = { field: "Created_Time", order: "asc" } as const;

export interface AccountsLinkedContactSummaryProps {
  accountRecord: RecordData;
  contactRecordPath: (recordId: RecordId) => string;
}

/** The contacts of a company: the oldest one, and all of them on request. */
export function AccountsLinkedContactSummary({
  accountRecord,
  contactRecordPath,
}: AccountsLinkedContactSummaryProps) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const readable = useModulePermission("Contacts", "view");
  const [expanded, setExpanded] = useState(false);
  const views = useViews("Contacts", { enabled: readable });
  const metadata = useModule("Contacts", { enabled: readable });
  const viewId = views.data?.find((view) => view.isDefault)?.id;
  // The server refuses an order by a field that is closed to the reader.
  const sortable = metadata.data?.fields.some(
    (field) => field.apiName === OLDEST_FIRST.field && isSortable(field),
  );
  const query = useMemo(() => {
    const filters: Criteria = {
      field: "Account_Name",
      comparator: "equal",
      value: accountRecord.id,
    };
    return { viewId: viewId ?? "pending", filters, ...(sortable ? { sort: OLDEST_FIRST } : {}) };
  }, [viewId, accountRecord.id, sortable]);
  const ready = readable && viewId !== undefined && !metadata.isLoading;
  const first = useRecordList(
    "Contacts",
    { ...query, page: 1, perPage: PAGE_SIZE },
    { enabled: ready },
  );
  const more = ready && Boolean(first.data?.moreRecords);
  const counted = useRecordCount(
    "Contacts",
    { viewId: query.viewId, filters: query.filters },
    { enabled: more },
  );
  const all = useAllRecordPages(
    "Contacts",
    { ...query, perPage: ALL_PAGE_SIZE },
    { enabled: more && expanded },
  );

  const loaded = first.data?.records ?? [];
  // What was read before is not shown any more once the server refuses it.
  if (!ready || first.isError || !loaded.length) return null;
  const everyone = more ? (all.isError ? undefined : all.data) : loaded;
  const open = expanded && everyone !== undefined;
  const contacts = open ? everyone : loaded.slice(0, 1);
  const total = more ? counted.data : loaded.length;
  const hidden = open || total === undefined ? 0 : total - contacts.length;
  // Without their number the others can still be asked for.
  const uncounted = !open && more && counted.isError;

  return (
    <section
      aria-label={t("recordUi.detail.contactsSummary")}
      data-accounts-contacts-summary
      className="detail-card detail-contacts-card"
    >
      <h3 className="detail-contacts-title">{display.getModulePlural("Contacts")}</h3>
      <ul>
        {contacts.map((contact) => (
          <li key={contact.id} className="detail-contact">
            <ContactLines contact={contact} href={contactRecordPath(contact.id)} />
          </li>
        ))}
      </ul>
      {hidden > 0 || uncounted ? (
        <button
          type="button"
          className="detail-contacts-more"
          disabled={expanded && all.isFetching}
          onClick={() => (expanded ? void all.refetch() : setExpanded(true))}
        >
          {hidden > 0
            ? t("recordUi.detail.moreContacts", { count: String(hidden) })
            : t("recordUi.detail.moreContactsUncounted")}
          <Icons.chevronDown aria-hidden className="size-3.5" />
        </button>
      ) : null}
      {expanded && all.isError ? (
        <p role="alert" className="text-center text-md text-danger">
          {t("recordUi.detail.moreContactsFailed")}
        </p>
      ) : null}
    </section>
  );
}
