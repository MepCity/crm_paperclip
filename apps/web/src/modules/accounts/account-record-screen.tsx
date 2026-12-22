"use client";

import type { RecordData } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useRef, useState } from "react";
import { ContactHierarchyModal } from "@/components/records/detail/contact-hierarchy-modal";
import {
  RecordDetailScreen,
  type RecordDetailScreenProps,
} from "@/components/records/detail/record-detail-screen";
import { useRecordCount, useViews } from "@/lib/api/client/hooks";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useParentActivityBadges } from "@/lib/records/use-parent-activities";
import { useCrmTranslate, useLocalizedDefinition } from "../leads/crm-i18n";
import { AccountContactsAssignDialog } from "./account-contacts-assign-dialog";
import { AccountDealsAssignDialog } from "./account-deals-assign-dialog";
import { accountsDetailTexts } from "./accounts-detail-texts";
import {
  openAccountCreateWithParentAccount,
  openCaseCreateWithAccountName,
  openContactCreateWithAccountName,
  openDealCreateWithAccountName,
  openInvoiceCreateWithAccountName,
  openQuoteCreateWithAccountName,
  openSalesOrderCreateWithAccountName,
} from "./accounts-record-create";
import { createAccountsRelatedLists } from "./accounts-related-lists";
export type AccountRecordScreenProps = Omit<RecordDetailScreenProps, "buildRelatedLists">;

function useAccountRelatedBadges(accountId: string) {
  const contactsViews = useViews("Contacts");
  const contactsViewId = useMemo(
    () => contactsViews.data?.find((view) => view.isDefault)?.id ?? null,
    [contactsViews.data],
  );
  const dealsViews = useViews("Deals");
  const dealsViewId = useMemo(
    () => dealsViews.data?.find((view) => view.isDefault)?.id ?? "all-deals",
    [dealsViews.data],
  );
  const contactsCountQuery = useRecordCount("Contacts", {
    viewId: contactsViewId ?? "all-contacts",
    filters: { field: "Account_Name", comparator: "equal", value: accountId },
  });
  const dealsCountQuery = useRecordCount("Deals", {
    viewId: dealsViewId,
    filters: { field: "Account_Name", comparator: "equal", value: accountId },
  });
  return useMemo(
    () => ({
      notes: 0,
      contacts: contactsCountQuery.data ?? 0,
      deals: dealsCountQuery.data ?? 0,
    }),
    [contactsCountQuery.data, dealsCountQuery.data],
  );
}

export function AccountRecordScreen({ definition, ...props }: AccountRecordScreenProps) {
  const router = useRouter();
  const t = useCrmTranslate();
  const localized = useLocalizedDefinition(definition, accountsDetailTexts);
  const relatedBadges = useAccountRelatedBadges(props.recordId);
  const activityBadges = useParentActivityBadges("Accounts", props.recordId);
  const badges = useMemo(
    () => ({ ...relatedBadges, ...activityBadges }),
    [relatedBadges, activityBadges],
  );
  const [hierarchyOpen, setHierarchyOpen] = useState(false);
  const [dealsAssignOpen, setDealsAssignOpen] = useState(false);
  const [contactsAssignOpen, setContactsAssignOpen] = useState(false);
  const [activeRecord, setActiveRecord] = useState<RecordData | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);

  const buildRelatedLists = useCallback(
    (record: RecordData) =>
      createAccountsRelatedLists({
        t,
        badges,
        handlers: {
          onHierarchyView: () => {
            triggerRef.current = document.activeElement as HTMLElement | null;
            setActiveRecord(record);
            setHierarchyOpen(true);
          },
          onContactsNew: () =>
            openContactCreateWithAccountName(props.orgSlug, record, (path) => router.push(path)),
          onMemberAccountNew: () =>
            openAccountCreateWithParentAccount(props.orgSlug, record, (path) => router.push(path)),
          onCasesNew: () =>
            openCaseCreateWithAccountName(props.orgSlug, record, (path) => router.push(path)),
          onContactsAssign: () => {
            setActiveRecord(record);
            setContactsAssignOpen(true);
          },
          onDealsAssign: () => {
            setActiveRecord(record);
            setDealsAssignOpen(true);
          },
          onDealsNew: () =>
            openDealCreateWithAccountName(props.orgSlug, record, (path) => router.push(path)),
          onQuotesNew: () =>
            openQuoteCreateWithAccountName(props.orgSlug, record, (path) => router.push(path)),
          onSalesOrdersNew: () =>
            openSalesOrderCreateWithAccountName(props.orgSlug, record, (path) => router.push(path)),
          onInvoicesNew: () =>
            openInvoiceCreateWithAccountName(props.orgSlug, record, (path) => router.push(path)),
        },
      }),
    [badges, props.orgSlug, router, t],
  );

  const contactRecordPath = useCallback(
    (contactId: string) => moduleRecordPath(props.orgSlug, "Contacts", contactId),
    [props.orgSlug],
  );

  const accountName = (activeRecord?.fields.Account_Name as string | undefined) ?? props.recordId;

  return (
    <>
      <RecordDetailScreen
        {...props}
        definition={localized}
        buildRelatedLists={buildRelatedLists}
        linkedContactSummaryPath={contactRecordPath}
      />
      {contactsAssignOpen ? (
        <AccountContactsAssignDialog
          account={{ id: props.recordId, name: accountName }}
          onClose={() => setContactsAssignOpen(false)}
        />
      ) : null}
      {dealsAssignOpen ? (
        <AccountDealsAssignDialog
          isOpen
          onClose={() => setDealsAssignOpen(false)}
          account={{ id: props.recordId, name: accountName }}
        />
      ) : null}
      {hierarchyOpen ? (
        <ContactHierarchyModal
          isOpen={hierarchyOpen}
          onClose={() => {
            setHierarchyOpen(false);
            triggerRef.current?.focus?.();
          }}
          orgSlug={props.orgSlug}
          account={{
            id: props.recordId,
            name: accountName,
          }}
          triggerElement={triggerRef.current}
        />
      ) : null}
    </>
  );
}
