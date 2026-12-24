import { createElement } from "react";
import { AdAttributionCardBody } from "@/components/records/ads/ad-attribution-card-body";
import { CadencesCardBody } from "@/components/records/cadences/cadences-card-body";
import { campaignsCardBody } from "@/components/records/campaigns/campaigns-card";
import { RelatedCasesCardBody } from "@/components/records/detail/related-cases-card-body";
import { RelatedDealsCardBody } from "@/components/records/detail/related-deals-card-body";
import { RelatedInvoicesCardBody } from "@/components/records/detail/related-invoices-card-body";
import { RelatedQuotesCardBody } from "@/components/records/detail/related-quotes-card-body";
import { ReportingContactsCardBody } from "@/components/records/detail/reporting-contacts-card-body";
import { JourneysCardBody } from "@/components/records/journeys/journeys-card-body";
import { WebformUsageCardBody } from "@/components/records/webforms/webform-usage-card-body";
import { Icons } from "@/components/ui/icon";
import { attachmentsCard } from "../attachments-card";
import { connectedRecordsCard } from "../connected-records-card";
import { emailsCard } from "../emails/record-card";
import { relatedRecordsBody } from "../inventory/related-lists";
import { type CrmTranslate, englishCrm } from "../leads/crm-i18n";
import { linkedRecordsList } from "../linked-records-list";
import { notesCardBody, openNotesComposer } from "../notes-card";
import { parentActivitiesBody } from "../parent-activity-cards";
import { SocialRecordCardBody } from "../social/social-record-card";
import type { RelatedListActivityColumnDefinition, RelatedListDefinition } from "../types";

export interface ContactsRelatedListHandlers {
  onHierarchyView?: () => void;
  onNewReportingContact?: () => void;
  onAddReportingContact?: () => void;
  onDealsNew?: () => void;
  onCasesNew?: () => void;
  onQuotesNew?: () => void;
  onInvoicesNew?: () => void;
  onSalesOrdersNew?: () => void;
  onPurchaseOrdersNew?: () => void;
  onAddCampaigns?: () => void;
}

export interface ContactsRelatedListBadges {
  deals?: number;
  campaigns?: number;
  openActivities?: number;
  closedActivities?: number;
}

/** D-30/D-31: the rail badge is the number of records the card holds; zero draws no badge. */
function activityBadge(
  columns: readonly RelatedListActivityColumnDefinition[],
  supplied?: number,
): number | undefined {
  const total = supplied ?? columns.reduce((sum, column) => sum + column.count, 0);
  return total > 0 ? total : undefined;
}

export function createContactsRelatedLists(
  handlers: ContactsRelatedListHandlers = {},
  badges: ContactsRelatedListBadges = {},
  t: CrmTranslate = englishCrm,
): readonly RelatedListDefinition[] {
  const dealsBadge = badges.deals !== undefined && badges.deals > 0 ? badges.deals : undefined;
  const openActivityColumns: readonly RelatedListActivityColumnDefinition[] = [
    {
      id: "open-tasks",
      title: t("records.chrome.openTasks"),
      count: 0,
      emptyText: t("records.chrome.noRecords"),
      icon: Icons.check,
    },
    {
      id: "open-meetings",
      title: t("records.chrome.openMeetings"),
      count: 0,
      emptyText: t("records.chrome.noRecords"),
      icon: Icons.calendar,
    },
  ];
  const closedActivityColumns: readonly RelatedListActivityColumnDefinition[] = [
    {
      id: "closed-tasks",
      title: t("records.chrome.closedTasks"),
      count: 0,
      emptyText: t("records.chrome.noRecords"),
      icon: Icons.check,
    },
    {
      id: "closed-meetings",
      title: t("records.chrome.closedMeetings"),
      count: 0,
      emptyText: t("records.chrome.noRecords"),
      icon: Icons.calendar,
    },
  ];
  return [
    {
      id: "notes",
      renderBody: notesCardBody("Contacts"),
      title: t("metadata.relatedLists.notes"),
      moduleKey: "M2",
      order: 1,
      targetId: "related-list-notes",
      railAction: {
        id: "notes-add",
        label: t("common.actions.add"),
        onAction: openNotesComposer,
      },
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "connected-records",
      renderCard: connectedRecordsCard("Contacts"),
      title: t("metadata.relatedLists.connectedRecords"),
      moduleKey: "P3", // Spec Module: '?', drawn with laterModule="P3"
      order: 2,
      targetId: "related-list-connected-records",
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "attachments",
      renderCard: attachmentsCard("Contacts"),
      title: t("metadata.relatedLists.attachments"),
      moduleKey: "M6",
      order: 3,
      targetId: "related-list-attachments",
      upperControls: [
        {
          id: "attach",
          label: t("crm.related.attach"),
          type: "split-button",
          moduleKey: "M6",
        },
      ],
      emptyStateText: t("records.chrome.noAttachment"),
    },
    {
      id: "cadences",
      renderBody: ({ record }) =>
        record
          ? createElement(CadencesCardBody, { module: "Contacts", recordId: record.id })
          : undefined,
      title: t("metadata.relatedLists.cadences"),
      moduleKey: "P3",
      order: 4,
      targetId: "related-list-cadences",
      upperControls: [
        {
          id: "enroll",
          label: t("crm.related.enroll"),
          type: "button",
          moduleKey: "P3",
        },
      ],
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "deals",
      renderBody: ({ record, recordPath, definition }) =>
        record
          ? createElement(RelatedDealsCardBody, {
              managerRecord: record,
              filterField: definition.recordFilterField ?? "Contact_Name",
              dealRecordPath: (id) => recordPath("Deals", id),
            })
          : undefined,
      title: t("metadata.relatedLists.deals"),
      moduleKey: "M4",
      order: 5,
      targetId: "related-list-deals",
      countBadge: dealsBadge,
      recordFilterField: "Contact_Name",
      upperControls: [
        {
          id: "new-deal",
          label: t("records.chrome.newDeal"),
          type: "button",
          moduleKey: "M4",
          onAction: handlers.onDealsNew,
        },
      ],
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "open-activities",
      renderBody: parentActivitiesBody("Contacts", "open"),
      title: t("metadata.relatedLists.openActivities"),
      moduleKey: "M5",
      order: 6,
      targetId: "related-list-open-activities",
      countBadge: activityBadge(openActivityColumns, badges.openActivities),
      upperControls: [
        {
          id: "add-new",
          label: t("records.chrome.addNew"),
          type: "split-button",
          moduleKey: "M5",
        },
        {
          id: "column-view-open",
          label: t("records.chrome.columnView"),
          type: "select",
          moduleKey: "M5",
        },
        {
          id: "table-plus-open",
          label: t("crm.related.customize"),
          type: "icon-button",
          moduleKey: "M11",
          icon: Icons.tablePlus,
        },
        {
          id: "expand-open",
          label: t("crm.related.expand"),
          type: "icon-button",
          moduleKey: "M5",
          icon: Icons.diagonalExpand,
        },
      ],
      activityColumns: openActivityColumns,
    },
    {
      id: "closed-activities",
      renderBody: parentActivitiesBody("Contacts", "closed"),
      title: t("metadata.relatedLists.closedActivities"),
      moduleKey: "M5",
      order: 7,
      targetId: "related-list-closed-activities",
      countBadge: activityBadge(closedActivityColumns, badges.closedActivities),
      upperControls: [
        {
          id: "column-view-closed",
          label: t("records.chrome.columnView"),
          type: "select",
          moduleKey: "M5",
        },
        {
          id: "table-plus-closed",
          label: t("crm.related.customize"),
          type: "icon-button",
          moduleKey: "M11",
          icon: Icons.tablePlus,
        },
        {
          id: "expand-closed",
          label: t("crm.related.expand"),
          type: "icon-button",
          moduleKey: "M5",
          icon: Icons.diagonalExpand,
        },
      ],
      activityColumns: closedActivityColumns,
    },
    {
      id: "invited-meetings",
      title: t("metadata.relatedLists.invitedMeetings"),
      moduleKey: "M5",
      order: 8,
      targetId: "related-list-invited-meetings",
      emptyStateText: t("records.chrome.noRecords"),
    },
    linkedRecordsList("Contacts", "Products", 9),
    {
      id: "cases",
      renderBody: ({ record, recordPath }) =>
        record
          ? createElement(RelatedCasesCardBody, {
              managerRecord: record,
              filterField: "Related_To",
              caseRecordPath: (id) => recordPath("Cases", id),
            })
          : undefined,
      title: t("metadata.relatedLists.cases"),
      moduleKey: "M2",
      order: 10,
      targetId: "related-list-cases",
      railAction: {
        id: "cases-add",
        label: t("common.actions.add"),
        moduleKey: "M2",
        onAction: handlers.onCasesNew,
      },
      upperControls: [
        {
          id: "assign-cases",
          label: t("records.chrome.assign"),
          type: "button",
          moduleKey: "M2",
        },
        {
          id: "new-case",
          label: t("records.chrome.new"),
          type: "button",
          moduleKey: "M2",
          onAction: handlers.onCasesNew,
        },
      ],
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "quotes",
      title: t("metadata.relatedLists.quotes"),
      moduleKey: "P2",
      order: 11,
      targetId: "related-list-quotes",
      upperControls: [
        {
          id: "assign-quotes",
          label: t("records.chrome.assign"),
          type: "button",
          moduleKey: "P2",
        },
        {
          id: "new-quote",
          label: t("records.chrome.new"),
          type: "button",
          onAction: handlers.onQuotesNew,
        },
      ],
      renderBody: ({ record, recordPath }) =>
        record
          ? createElement(RelatedQuotesCardBody, {
              managerRecord: record,
              filterField: "Contact_Name",
              columns: ["Subject", "Quote_Stage", "Grand_Total", "Owner"],
              quoteRecordPath: (id) => recordPath("Quotes", id),
            })
          : null,
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "sales-orders",
      title: t("metadata.relatedLists.salesOrders"),
      moduleKey: "P2",
      order: 12,
      targetId: "related-list-sales-orders",
      upperControls: [
        {
          id: "assign-sales-orders",
          label: t("records.chrome.assign"),
          type: "button",
          moduleKey: "P2",
        },
        {
          id: "new-sales-order",
          label: t("records.chrome.new"),
          type: "button",
          onAction: handlers.onSalesOrdersNew,
        },
      ],
      renderBody: relatedRecordsBody("Sales_Orders", "Contact_Name"),
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "purchase-orders",
      title: t("metadata.relatedLists.purchaseOrders"),
      moduleKey: "P2",
      order: 13,
      targetId: "related-list-purchase-orders",
      upperControls: [
        {
          id: "assign-purchase-orders",
          label: t("records.chrome.assign"),
          type: "button",
          moduleKey: "P2",
        },
        {
          id: "new-purchase-order",
          label: t("records.chrome.new"),
          type: "button",
          onAction: handlers.onPurchaseOrdersNew,
        },
      ],
      renderBody: relatedRecordsBody("Purchase_Orders", "Contact_Name"),
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "emails",
      renderCard: emailsCard("Contacts"),
      title: t("metadata.relatedLists.emails"),
      moduleKey: "M10",
      order: 14,
      targetId: "related-list-emails",
      upperControls: [
        {
          id: "compose-email",
          label: t("crm.related.composeEmail"),
          type: "button",
          moduleKey: "M10",
        },
      ],
      subtabs: [
        { id: "mails", label: t("crm.related.mails") },
        { id: "drafts", label: t("records.chrome.drafts") },
        { id: "scheduled", label: t("crm.related.scheduled") },
      ],
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "invoices",
      title: t("metadata.relatedLists.invoices"),
      moduleKey: "P2",
      order: 15,
      targetId: "related-list-invoices",
      railAction: {
        id: "invoices-add",
        label: t("common.actions.add"),
        moduleKey: "P2",
      },
      upperControls: [
        {
          id: "assign-invoices",
          label: t("records.chrome.assign"),
          type: "button",
          moduleKey: "P2",
        },
        {
          id: "new-invoice",
          label: t("records.chrome.new"),
          type: "button",
          onAction: handlers.onInvoicesNew,
        },
      ],
      renderBody: ({ record, recordPath }) =>
        record
          ? createElement(RelatedInvoicesCardBody, {
              managerRecord: record,
              filterField: "Contact_Name",
              columns: ["Subject", "Status", "Grand_Total", "Owner"],
              invoiceRecordPath: (id) => recordPath("Invoices", id),
            })
          : null,
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "campaigns",
      renderBody: ({ record, recordPath }) =>
        record
          ? campaignsCardBody("Contacts", record.id, (id) => recordPath("Campaigns", id))
          : undefined,
      title: t("metadata.relatedLists.campaigns"),
      // The card is live; "M2" keeps the rail entry and controls unlocked.
      moduleKey: "M2",
      countBadge:
        badges.campaigns !== undefined && badges.campaigns > 0 ? badges.campaigns : undefined,
      order: 16,
      targetId: "related-list-campaigns",
      railAction: {
        id: "add-campaigns",
        label: t("records.chrome.addCampaignRecords"),
        onAction: handlers.onAddCampaigns,
      },
      upperControls: [
        {
          id: "add-campaigns",
          label: t("records.chrome.addCampaignRecords"),
          type: "button",
          onAction: handlers.onAddCampaigns,
        },
      ],
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "social",
      title: t("metadata.relatedLists.social"),
      // The card is static and local; "M2" keeps the rail entry unlocked.
      moduleKey: "M2",
      order: 17,
      targetId: "related-list-social",
      renderBody: () => createElement(SocialRecordCardBody),
    },
    {
      id: "reporting-contacts",
      renderBody: ({ record, module, orgSlug, recordPath }) =>
        record && module
          ? createElement(ReportingContactsCardBody, {
              managerRecord: record,
              orgSlug,
              recordPath: (id) => recordPath(module, id),
            })
          : undefined,
      title: t("crm.related.reportingContacts"),
      moduleKey: "M2",
      order: 18,
      targetId: "related-list-reporting-contacts",
      railAction: {
        id: "reporting-contacts-add",
        label: t("common.actions.add"),
        moduleKey: "M2",
        onAction: handlers.onAddReportingContact,
      },
      upperControls: [
        {
          id: "hierarchy-view",
          label: t("records.chrome.hierarchyView"),
          type: "button",
          moduleKey: "M2",
          position: "after-title",
          onAction: handlers.onHierarchyView,
        },
        {
          id: "new-reporting-contact",
          label: t("records.chrome.new"),
          type: "button",
          moduleKey: "M2",
          onAction: handlers.onNewReportingContact,
        },
      ],
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "voice-of-the-customer",
      title: t("crm.related.voiceOfCustomer"),
      moduleKey: "P3",
      order: 19,
      targetId: "related-list-voice-of-the-customer",
      introductoryText: t("crm.related.voiceOfCustomerIntro"),
      bodyAction: {
        id: "enable-feature",
        label: t("crm.related.enableFeature"),
        moduleKey: "P3",
      },
    },
    {
      id: "webform-usage",
      onlyWhenUsed: true,
      renderBody: ({ record }) =>
        record
          ? createElement(WebformUsageCardBody, { module: "Contacts", recordId: record.id })
          : undefined,
      title: t("metadata.relatedLists.webformUsage"),
      moduleKey: "M2",
      order: 20,
      targetId: "related-list-webform-usage",
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "journeys",
      onlyWhenUsed: true,
      renderBody: ({ record }) =>
        record
          ? createElement(JourneysCardBody, { module: "Contacts", recordId: record.id })
          : undefined,
      title: t("crm.related.journeys"),
      moduleKey: "M2",
      order: 21,
      targetId: "related-list-journeys",
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "ad-attribution",
      onlyWhenUsed: true,
      renderBody: ({ record }) =>
        record
          ? createElement(AdAttributionCardBody, { module: "Contacts", recordId: record.id })
          : undefined,
      title: t("crm.related.adAttribution"),
      moduleKey: "M2",
      order: 22,
      targetId: "related-list-ad-attribution",
      emptyStateText: t("records.chrome.noRecords"),
    },
  ];
}

export const contactsRelatedLists = createContactsRelatedLists();
