import { createElement } from "react";
import {
  AD_ATTRIBUTION_TITLE,
  AdAttributionCardBody,
} from "@/components/records/ads/ad-attribution-card-body";
import { CadencesCardBody } from "@/components/records/cadences/cadences-card-body";
import { campaignsCardBody } from "@/components/records/campaigns/campaigns-card";
import { RelatedCasesCardBody } from "@/components/records/detail/related-cases-card-body";
import { RelatedDealsCardBody } from "@/components/records/detail/related-deals-card-body";
import { RelatedInvoicesCardBody } from "@/components/records/detail/related-invoices-card-body";
import { RelatedQuotesCardBody } from "@/components/records/detail/related-quotes-card-body";
import { ReportingContactsCardBody } from "@/components/records/detail/reporting-contacts-card-body";
import {
  JOURNEYS_RELATED_TITLE,
  JourneysCardBody,
} from "@/components/records/journeys/journeys-card-body";
import {
  WEBFORM_USAGE_TITLE,
  WebformUsageCardBody,
} from "@/components/records/webforms/webform-usage-card-body";
import { Icons } from "@/components/ui/icon";
import { attachmentsCard } from "../attachments-card";
import { emailsCard } from "../emails/record-card";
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
): readonly RelatedListDefinition[] {
  const dealsBadge = badges.deals !== undefined && badges.deals > 0 ? badges.deals : undefined;
  const openActivityColumns: readonly RelatedListActivityColumnDefinition[] = [
    {
      id: "open-tasks",
      title: "Open Tasks",
      count: 0,
      emptyText: "No records found",
      icon: Icons.check,
    },
    {
      id: "open-meetings",
      title: "Open Meetings",
      count: 0,
      emptyText: "No records found",
      icon: Icons.calendar,
    },
  ];
  const closedActivityColumns: readonly RelatedListActivityColumnDefinition[] = [
    {
      id: "closed-tasks",
      title: "Closed Tasks",
      count: 0,
      emptyText: "No records found",
      icon: Icons.check,
    },
    {
      id: "closed-meetings",
      title: "Closed Meetings",
      count: 0,
      emptyText: "No records found",
      icon: Icons.calendar,
    },
  ];
  return [
    {
      id: "notes",
      renderBody: notesCardBody("Contacts"),
      title: "Notes",
      moduleKey: "M2",
      order: 1,
      targetId: "related-list-notes",
      railAction: {
        id: "notes-add",
        label: "Add",
        onAction: openNotesComposer,
      },
      emptyStateText: "No records found",
    },
    {
      id: "connected-records",
      title: "Connected Records",
      moduleKey: "P3", // Spec Module: '?', drawn with laterModule="P3"
      order: 2,
      targetId: "related-list-connected-records",
      emptyStateText: "No records found",
    },
    {
      id: "attachments",
      renderCard: attachmentsCard("Contacts"),
      title: "Attachments",
      moduleKey: "M6",
      order: 3,
      targetId: "related-list-attachments",
      upperControls: [
        {
          id: "attach",
          label: "Attach",
          type: "split-button",
          moduleKey: "M6",
        },
      ],
      emptyStateText: "No Attachment",
    },
    {
      id: "cadences",
      renderBody: ({ record }) =>
        record
          ? createElement(CadencesCardBody, { module: "Contacts", recordId: record.id })
          : undefined,
      title: "Cadences",
      moduleKey: "P3",
      order: 4,
      targetId: "related-list-cadences",
      upperControls: [
        {
          id: "enroll",
          label: "Enroll",
          type: "button",
          moduleKey: "P3",
        },
      ],
      emptyStateText: "No records found",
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
      title: "Deals",
      moduleKey: "M4",
      order: 5,
      targetId: "related-list-deals",
      countBadge: dealsBadge,
      recordFilterField: "Contact_Name",
      upperControls: [
        {
          id: "new-deal",
          label: "New Deal",
          type: "button",
          moduleKey: "M4",
          onAction: handlers.onDealsNew,
        },
      ],
      emptyStateText: "No records found",
    },
    {
      id: "open-activities",
      renderBody: parentActivitiesBody("Contacts", "open"),
      title: "Open Activities",
      moduleKey: "M5",
      order: 6,
      targetId: "related-list-open-activities",
      countBadge: activityBadge(openActivityColumns, badges.openActivities),
      upperControls: [
        {
          id: "add-new",
          label: "Add New",
          type: "split-button",
          moduleKey: "M5",
        },
        {
          id: "column-view-open",
          label: "Column View",
          type: "select",
          moduleKey: "M5",
        },
        {
          id: "table-plus-open",
          label: "Customize",
          type: "icon-button",
          moduleKey: "M11",
          icon: Icons.tablePlus,
        },
        {
          id: "expand-open",
          label: "Expand",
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
      title: "Closed Activities",
      moduleKey: "M5",
      order: 7,
      targetId: "related-list-closed-activities",
      countBadge: activityBadge(closedActivityColumns, badges.closedActivities),
      upperControls: [
        {
          id: "column-view-closed",
          label: "Column View",
          type: "select",
          moduleKey: "M5",
        },
        {
          id: "table-plus-closed",
          label: "Customize",
          type: "icon-button",
          moduleKey: "M11",
          icon: Icons.tablePlus,
        },
        {
          id: "expand-closed",
          label: "Expand",
          type: "icon-button",
          moduleKey: "M5",
          icon: Icons.diagonalExpand,
        },
      ],
      activityColumns: closedActivityColumns,
    },
    {
      id: "invited-meetings",
      title: "Invited Meetings",
      moduleKey: "M5",
      order: 8,
      targetId: "related-list-invited-meetings",
      emptyStateText: "No records found",
    },
    {
      id: "products",
      title: "Products",
      moduleKey: "P2",
      order: 9,
      targetId: "related-list-products",
      upperControls: [
        {
          id: "add-products",
          label: "Add Products",
          type: "button",
          moduleKey: "P2",
        },
      ],
      emptyStateText: "No records found",
    },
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
      title: "Cases",
      moduleKey: "M2",
      order: 10,
      targetId: "related-list-cases",
      railAction: {
        id: "cases-add",
        label: "Add",
        moduleKey: "M2",
        onAction: handlers.onCasesNew,
      },
      upperControls: [
        {
          id: "assign-cases",
          label: "Assign",
          type: "button",
          moduleKey: "M2",
        },
        {
          id: "new-case",
          label: "New",
          type: "button",
          moduleKey: "M2",
          onAction: handlers.onCasesNew,
        },
      ],
      emptyStateText: "No records found",
    },
    {
      id: "quotes",
      title: "Quotes",
      moduleKey: "P2",
      order: 11,
      targetId: "related-list-quotes",
      upperControls: [
        {
          id: "assign-quotes",
          label: "Assign",
          type: "button",
          moduleKey: "P2",
        },
        {
          id: "new-quote",
          label: "New",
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
      emptyStateText: "No records found",
    },
    {
      id: "sales-orders",
      title: "Sales Orders",
      moduleKey: "P2",
      order: 12,
      targetId: "related-list-sales-orders",
      upperControls: [
        {
          id: "assign-sales-orders",
          label: "Assign",
          type: "button",
          moduleKey: "P2",
        },
        {
          id: "new-sales-order",
          label: "New",
          type: "button",
          moduleKey: "P2",
        },
      ],
      emptyStateText: "No records found",
    },
    {
      id: "purchase-orders",
      title: "Purchase Orders",
      moduleKey: "P2",
      order: 13,
      targetId: "related-list-purchase-orders",
      upperControls: [
        {
          id: "assign-purchase-orders",
          label: "Assign",
          type: "button",
          moduleKey: "P2",
        },
        {
          id: "new-purchase-order",
          label: "New",
          type: "button",
          moduleKey: "P2",
        },
      ],
      emptyStateText: "No records found",
    },
    {
      id: "emails",
      renderCard: emailsCard("Contacts"),
      title: "Emails",
      moduleKey: "M10",
      order: 14,
      targetId: "related-list-emails",
      upperControls: [
        {
          id: "compose-email",
          label: "Compose Email",
          type: "button",
          moduleKey: "M10",
        },
      ],
      subtabs: [
        { id: "mails", label: "Mails" },
        { id: "drafts", label: "Drafts" },
        { id: "scheduled", label: "Scheduled" },
      ],
      emptyStateText: "No records found",
    },
    {
      id: "invoices",
      title: "Invoices",
      moduleKey: "P2",
      order: 15,
      targetId: "related-list-invoices",
      railAction: {
        id: "invoices-add",
        label: "Add",
        moduleKey: "P2",
      },
      upperControls: [
        {
          id: "assign-invoices",
          label: "Assign",
          type: "button",
          moduleKey: "P2",
        },
        {
          id: "new-invoice",
          label: "New",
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
      emptyStateText: "No records found",
    },
    {
      id: "campaigns",
      renderBody: ({ record, recordPath }) =>
        record
          ? campaignsCardBody("Contacts", record.id, (id) => recordPath("Campaigns", id))
          : undefined,
      title: "Campaigns",
      // The card is live; "M2" keeps the rail entry and controls unlocked.
      moduleKey: "M2",
      countBadge:
        badges.campaigns !== undefined && badges.campaigns > 0 ? badges.campaigns : undefined,
      order: 16,
      targetId: "related-list-campaigns",
      railAction: {
        id: "add-campaigns",
        label: "Add Campaigns",
        onAction: handlers.onAddCampaigns,
      },
      upperControls: [
        {
          id: "add-campaigns",
          label: "Add Campaigns",
          type: "button",
          onAction: handlers.onAddCampaigns,
        },
      ],
      emptyStateText: "No records found",
    },
    {
      id: "social",
      title: "Social",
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
      title: "Reporting Contacts",
      moduleKey: "M2",
      order: 18,
      targetId: "related-list-reporting-contacts",
      railAction: {
        id: "reporting-contacts-add",
        label: "Add",
        moduleKey: "M2",
        onAction: handlers.onAddReportingContact,
      },
      upperControls: [
        {
          id: "hierarchy-view",
          label: "Hierarchy View",
          type: "button",
          moduleKey: "M2",
          position: "after-title",
          onAction: handlers.onHierarchyView,
        },
        {
          id: "new-reporting-contact",
          label: "New",
          type: "button",
          moduleKey: "M2",
          onAction: handlers.onNewReportingContact,
        },
      ],
      emptyStateText: "No records found",
    },
    {
      id: "voice-of-the-customer",
      title: "Voice of the Customer",
      moduleKey: "P3",
      order: 19,
      targetId: "related-list-voice-of-the-customer",
      introductoryText:
        "Voice of the Customer provides various visualizations based on individual customer feedback. Gain deeper insights into your customer's voices through Voice of the Customer feature.",
      bodyAction: {
        id: "enable-feature",
        label: "Enable feature",
        moduleKey: "P3",
      },
    },
    {
      id: "webform-usage",
      renderBody: ({ record }) =>
        record
          ? createElement(WebformUsageCardBody, { module: "Contacts", recordId: record.id })
          : undefined,
      title: WEBFORM_USAGE_TITLE,
      moduleKey: "M2",
      order: 20,
      targetId: "related-list-webform-usage",
      emptyStateText: "No records found",
    },
    {
      id: "journeys",
      renderBody: ({ record }) =>
        record
          ? createElement(JourneysCardBody, { module: "Contacts", recordId: record.id })
          : undefined,
      title: JOURNEYS_RELATED_TITLE,
      moduleKey: "M2",
      order: 21,
      targetId: "related-list-journeys",
      emptyStateText: "No records found",
    },
    {
      id: "ad-attribution",
      renderBody: ({ record }) =>
        record
          ? createElement(AdAttributionCardBody, { module: "Contacts", recordId: record.id })
          : undefined,
      title: AD_ATTRIBUTION_TITLE,
      moduleKey: "M2",
      order: 22,
      targetId: "related-list-ad-attribution",
      emptyStateText: "No records found",
    },
  ];
}

export const contactsRelatedLists = createContactsRelatedLists();
