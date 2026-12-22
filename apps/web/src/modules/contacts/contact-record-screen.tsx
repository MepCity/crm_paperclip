"use client";

import type { RecordData } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useRef, useState } from "react";
import { useCampaignsCard } from "@/components/records/campaigns/campaigns-card";
import { ContactHierarchyModal } from "@/components/records/detail/contact-hierarchy-modal";
import {
  RecordDetailScreen,
  type RecordDetailScreenProps,
} from "@/components/records/detail/record-detail-screen";
import { useRecordCount, useViews } from "@/lib/api/client/hooks";
import { useParentActivityBadges } from "@/lib/records/use-parent-activities";
import { useCrmTranslate, useLocalizedDefinition } from "../leads/crm-i18n";
import { contactsDetailTexts } from "./contacts-detail-texts";
import {
  openCaseCreateWithContact,
  openContactCreateWithReportingTo,
  openDealCreateWithContact,
  openInvoiceCreateWithContact,
  openPurchaseOrderCreateWithContact,
  openQuoteCreateWithContact,
  openSalesOrderCreateWithContact,
} from "./contacts-record-create";
import { createContactsRelatedLists } from "./contacts-related-lists";

export type ContactRecordScreenProps = Omit<RecordDetailScreenProps, "buildRelatedLists">;

function useContactDealsBadge(contactId: string) {
  const dealsViews = useViews("Deals");
  const dealsViewId = useMemo(
    () => dealsViews.data?.find((view) => view.isDefault)?.id ?? "all-deals",
    [dealsViews.data],
  );
  const dealsCountQuery = useRecordCount("Deals", {
    viewId: dealsViewId,
    filters: { field: "Contact_Name", comparator: "equal", value: contactId },
  });
  return dealsCountQuery.data ?? 0;
}

export function ContactRecordScreen({ definition, ...props }: ContactRecordScreenProps) {
  const router = useRouter();
  const t = useCrmTranslate();
  const localized = useLocalizedDefinition(definition, contactsDetailTexts);
  const dealsBadge = useContactDealsBadge(props.recordId);
  const activityBadges = useParentActivityBadges("Contacts", props.recordId);
  const campaigns = useCampaignsCard("Contacts", props.recordId);
  const [hierarchyOpen, setHierarchyOpen] = useState(false);
  const [activeRecord, setActiveRecord] = useState<RecordData | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);

  const buildRelatedLists = useCallback(
    (record: RecordData) =>
      createContactsRelatedLists(
        {
          onHierarchyView: () => {
            triggerRef.current = document.activeElement as HTMLElement | null;
            setActiveRecord(record);
            setHierarchyOpen(true);
          },
          onNewReportingContact: () =>
            openContactCreateWithReportingTo(props.orgSlug, record, (path) => router.push(path)),
          onAddReportingContact: () =>
            openContactCreateWithReportingTo(props.orgSlug, record, (path) => router.push(path)),
          onCasesNew: () =>
            openCaseCreateWithContact(props.orgSlug, record, (path) => router.push(path)),
          onDealsNew: () =>
            openDealCreateWithContact(props.orgSlug, record, (path) => router.push(path)),
          onQuotesNew: () =>
            openQuoteCreateWithContact(props.orgSlug, record, (path) => router.push(path)),
          onSalesOrdersNew: () =>
            openSalesOrderCreateWithContact(props.orgSlug, record, (path) => router.push(path)),
          onPurchaseOrdersNew: () =>
            openPurchaseOrderCreateWithContact(props.orgSlug, record, (path) => router.push(path)),
          onInvoicesNew: () =>
            openInvoiceCreateWithContact(props.orgSlug, record, (path) => router.push(path)),
          onAddCampaigns: campaigns.onAdd,
        },
        { deals: dealsBadge, campaigns: campaigns.badge, ...activityBadges },
        t,
      ),
    [dealsBadge, activityBadges, campaigns.badge, campaigns.onAdd, props.orgSlug, router, t],
  );

  return (
    <>
      <RecordDetailScreen {...props} definition={localized} buildRelatedLists={buildRelatedLists} />
      {campaigns.dialog}
      {hierarchyOpen ? (
        <ContactHierarchyModal
          isOpen={hierarchyOpen}
          onClose={() => {
            setHierarchyOpen(false);
            triggerRef.current?.focus?.();
          }}
          orgSlug={props.orgSlug}
          contact={{
            id: props.recordId,
            record: activeRecord,
          }}
          triggerElement={triggerRef.current}
        />
      ) : null}
    </>
  );
}
