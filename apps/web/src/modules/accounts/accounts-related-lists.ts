import { createElement } from "react";
import { CadencesCardBody } from "@/components/records/cadences/cadences-card-body";
import { AccountContactsCardBody } from "@/components/records/detail/account-contacts-card-body";
import { AccountMemberAccountsCardBody } from "@/components/records/detail/account-member-accounts-card-body";
import { RelatedCasesCardBody } from "@/components/records/detail/related-cases-card-body";
import { RelatedDealsCardBody } from "@/components/records/detail/related-deals-card-body";
import { RelatedInvoicesCardBody } from "@/components/records/detail/related-invoices-card-body";
import { RelatedQuotesCardBody } from "@/components/records/detail/related-quotes-card-body";
import { JourneysCardBody } from "@/components/records/journeys/journeys-card-body";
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
import type {
  RelatedListActivityColumnDefinition,
  RelatedListDefinition,
  RelatedListRailLinksGroupDefinition,
  RelatedListTableRowDefinition,
} from "../types";
import { buildAccountsRelatedListRail } from "./accounts-detail-texts";

export interface AccountsRelatedListHandlers {
  onHierarchyView?: () => void;
  onContactsAssign?: () => void;
  onContactsNew?: () => void;
  onContactsEdit?: () => void;
  onMemberAccountNew?: () => void;
  onDealsAssign?: () => void;
  onDealsNew?: () => void;
  onCasesNew?: () => void;
  onCasesAssign?: () => void;
  onQuotesAssign?: () => void;
  onInvoicesAssign?: () => void;
  onQuotesNew?: () => void;
  onInvoicesNew?: () => void;
  onSalesOrdersNew?: () => void;
  onProjectsNew?: () => void;
}

export interface AccountsRelatedListRailDefinition {
  organizeAriaLabel: string;
  linksGroup: RelatedListRailLinksGroupDefinition;
}

export const accountsRelatedListRail: AccountsRelatedListRailDefinition =
  buildAccountsRelatedListRail(englishCrm);

function contactsTableColumns(t: CrmTranslate) {
  return [
    { id: "contactName", cellKind: "recordLink", label: t("metadata.fields.Contact_Name") },
    { id: "email", cellKind: "emailLink", label: t("metadata.fields.Email") },
    { id: "phone", cellKind: "phoneAction", label: t("metadata.fields.Phone") },
    { id: "mobile", label: t("metadata.fields.Mobile") },
    { id: "fax", label: t("metadata.fields.Fax") },
    { id: "contactOwner", label: t("metadata.fields.Contact_Owner") },
  ] as const;
}

export const accountsContactsTablePreviewRows: readonly RelatedListTableRowDefinition[] = [
  {
    id: "preview-contact-1",
    cells: {
      contactName: "Example Contact",
      email: "contact@example.org",
      phone: "555-0100",
      mobile: "555-0101",
      fax: "555-0102",
      contactOwner: "Alex Morgan",
    },
    recordLink: { href: "#preview-contact-1" },
    emailLink: { href: "mailto:contact@example.org" },
    phoneAction: { moduleKey: "M5" },
  },
];

export type AccountsRelatedListBadges = {
  notes?: number;
  contacts?: number;
  deals?: number;
  openActivities?: number;
  closedActivities?: number;
};

export type CreateAccountsRelatedListsOptions = {
  /** Interface-language lookup; English when omitted. */
  t?: CrmTranslate;
  handlers?: AccountsRelatedListHandlers;
  badges?: AccountsRelatedListBadges;
  includeContactsPreview?: boolean;
};

function badgeValue(count: number | undefined): number | undefined {
  return count !== undefined && count > 0 ? count : undefined;
}

/** AD-30/AD-31: the rail badge is the number of records the card holds; zero draws no badge. */
function activityCount(
  columns: readonly RelatedListActivityColumnDefinition[],
  supplied: number | undefined,
): number | undefined {
  return supplied ?? columns.reduce((total, column) => total + column.count, 0);
}

export function createAccountsRelatedLists(
  options: CreateAccountsRelatedListsOptions = {},
): readonly RelatedListDefinition[] {
  const { handlers = {}, badges = {}, includeContactsPreview = false, t = englishCrm } = options;
  const notesBadge = badges.notes !== undefined ? badgeValue(badges.notes) : badgeValue(1);
  const contactsBadge = badges.contacts !== undefined ? badgeValue(badges.contacts) : badgeValue(1);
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
  const openActivitiesBadge = badgeValue(activityCount(openActivityColumns, badges.openActivities));
  const closedActivitiesBadge = badgeValue(
    activityCount(closedActivityColumns, badges.closedActivities),
  );

  return [
    {
      id: "notes",
      renderBody: notesCardBody("Accounts"),
      title: t("metadata.relatedLists.notes"),
      moduleKey: "M2",
      order: 1,
      targetId: "related-list-notes",
      countBadge: notesBadge,
      railAction: {
        id: "notes-add",
        label: t("common.actions.add"),
        onAction: openNotesComposer,
      },
      notesShowMore: true,
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "connected-records",
      renderCard: connectedRecordsCard("Accounts"),
      title: t("metadata.relatedLists.connectedRecords"),
      moduleKey: "P3",
      order: 2,
      targetId: "related-list-connected-records",
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "attachments",
      renderCard: attachmentsCard("Accounts"),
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
      id: "deals",
      renderBody: ({ record, recordPath, definition }) =>
        record
          ? createElement(RelatedDealsCardBody, {
              managerRecord: record,
              filterField: definition.recordFilterField ?? "Account_Name",
              dealRecordPath: (id) => recordPath("Deals", id),
            })
          : undefined,
      title: t("metadata.relatedLists.deals"),
      moduleKey: "M4",
      order: 4,
      targetId: "related-list-deals",
      countBadge: badgeValue(badges.deals),
      recordFilterField: "Account_Name",
      railAction: {
        id: "deals-add",
        label: t("common.actions.add"),
        moduleKey: "M4",
        onAction: handlers.onDealsNew,
      },
      upperControls: [
        {
          id: "assign-deals",
          label: t("records.chrome.assign"),
          type: "button",
          moduleKey: "M4",
          onAction: handlers.onDealsAssign,
        },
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
      id: "contacts",
      renderBody: ({ record, orgSlug, recordPath, definition }) =>
        record && !definition.tablePreviewRows?.length
          ? createElement(AccountContactsCardBody, {
              accountRecord: record,
              orgSlug,
              contactRecordPath: (id) => recordPath("Contacts", id),
            })
          : undefined,
      title: t("metadata.relatedLists.contacts"),
      moduleKey: "M2",
      order: 5,
      targetId: "related-list-contacts",
      countBadge: contactsBadge,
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
          id: "assign-contacts",
          label: t("records.chrome.assign"),
          type: "button",
          moduleKey: "M2",
          onAction: handlers.onContactsAssign,
        },
        {
          id: "new-contact",
          label: t("records.chrome.new"),
          type: "button",
          moduleKey: "M2",
          onAction: handlers.onContactsNew,
        },
        {
          id: "edit-contacts",
          label: t("common.actions.edit"),
          type: "button",
          moduleKey: "M2",
          onAction: handlers.onContactsEdit,
        },
        {
          id: "table-plus-contacts",
          label: t("crm.related.customize"),
          type: "icon-button",
          moduleKey: "M11",
          icon: Icons.tablePlus,
        },
        {
          id: "expand-contacts",
          label: t("crm.related.expand"),
          type: "icon-button",
          moduleKey: "M2",
          icon: Icons.diagonalExpand,
        },
      ],
      tableColumns: [...contactsTableColumns(t)],
      ...(includeContactsPreview ? { tablePreviewRows: accountsContactsTablePreviewRows } : {}),
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "emails",
      renderCard: emailsCard("Accounts"),
      title: t("metadata.relatedLists.emails"),
      moduleKey: "M10",
      order: 6,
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
      subtabRowEndControl: {
        id: "sent-mail-source",
        label: t("crm.related.sent"),
        type: "select",
        moduleKey: "M10",
      },
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "open-activities",
      renderBody: parentActivitiesBody("Accounts", "open"),
      title: t("metadata.relatedLists.openActivities"),
      moduleKey: "M5",
      order: 7,
      targetId: "related-list-open-activities",
      countBadge: openActivitiesBadge,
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
      renderBody: parentActivitiesBody("Accounts", "closed"),
      title: t("metadata.relatedLists.closedActivities"),
      moduleKey: "M5",
      order: 8,
      targetId: "related-list-closed-activities",
      countBadge: closedActivitiesBadge,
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
    linkedRecordsList("Accounts", "Products", 9),
    {
      id: "quotes",
      title: t("metadata.relatedLists.quotes"),
      moduleKey: "P2",
      order: 10,
      targetId: "related-list-quotes",
      upperControls: [
        {
          id: "assign-quotes",
          label: t("records.chrome.assign"),
          type: "button",
          ...(handlers.onQuotesAssign
            ? { onAction: handlers.onQuotesAssign }
            : { moduleKey: "P2" }),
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
              filterField: "Account_Name",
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
      order: 11,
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
      renderBody: relatedRecordsBody("Sales_Orders", "Account_Name"),
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "invoices",
      title: t("metadata.relatedLists.invoices"),
      moduleKey: "P2",
      order: 12,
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
          ...(handlers.onInvoicesAssign
            ? { onAction: handlers.onInvoicesAssign }
            : { moduleKey: "P2" }),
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
              filterField: "Account_Name",
              columns: ["Subject", "Status", "Grand_Total", "Owner"],
              invoiceRecordPath: (id) => recordPath("Invoices", id),
            })
          : null,
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "member-accounts",
      renderBody: ({ record, orgSlug, recordPath }) =>
        record
          ? createElement(AccountMemberAccountsCardBody, {
              parentRecord: record,
              orgSlug,
              accountRecordPath: (id) => recordPath("Accounts", id),
            })
          : undefined,
      title: t("metadata.relatedLists.memberAccounts"),
      moduleKey: "M3",
      order: 13,
      targetId: "related-list-member-accounts",
      railAction: {
        id: "member-accounts-add",
        label: t("common.actions.add"),
        moduleKey: "M3",
        onAction: handlers.onMemberAccountNew,
      },
      upperControls: [
        {
          id: "new-member-account",
          label: t("records.chrome.new"),
          type: "button",
          moduleKey: "M3",
          onAction: handlers.onMemberAccountNew,
        },
      ],
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "cases",
      renderBody: ({ record, recordPath }) =>
        record
          ? createElement(RelatedCasesCardBody, {
              managerRecord: record,
              filterField: "Account_Name",
              caseRecordPath: (id) => recordPath("Cases", id),
            })
          : undefined,
      title: t("metadata.relatedLists.cases"),
      moduleKey: "M3",
      order: 14,
      targetId: "related-list-cases",
      upperControls: [
        {
          id: "assign-cases",
          label: t("records.chrome.assign"),
          type: "button",
          moduleKey: "M3",
          onAction: handlers.onCasesAssign,
        },
        {
          id: "new-case",
          label: t("records.chrome.new"),
          type: "button",
          moduleKey: "M3",
          onAction: handlers.onCasesNew,
        },
      ],
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "social",
      title: t("metadata.relatedLists.social"),
      // The card is static and local; "M2" keeps the rail entry unlocked.
      moduleKey: "M2",
      order: 15,
      targetId: "related-list-social",
      renderBody: () => createElement(SocialRecordCardBody),
    },
    {
      id: "cadences",
      renderBody: ({ record }) =>
        record
          ? createElement(CadencesCardBody, { module: "Accounts", recordId: record.id })
          : undefined,
      title: t("metadata.relatedLists.cadences"),
      moduleKey: "P3",
      order: 16,
      targetId: "related-list-cadences",
      railAction: {
        id: "cadences-enroll",
        label: t("crm.related.enroll"),
        moduleKey: "P3",
      },
      upperControls: [
        {
          id: "enroll",
          label: t("crm.related.enroll"),
          type: "button",
          moduleKey: "P3",
        },
      ],
    },
    {
      id: "journeys",
      onlyWhenUsed: true,
      renderBody: ({ record }) =>
        record
          ? createElement(JourneysCardBody, { module: "Accounts", recordId: record.id })
          : undefined,
      title: t("crm.related.journeys"),
      moduleKey: "M2",
      order: 17,
      targetId: "related-list-journeys",
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "projects",
      title: t("metadata.relatedLists.projects"),
      moduleKey: "P2",
      order: 18,
      targetId: "related-list-projects",
      upperControls: [
        {
          id: "new-project",
          label: t("records.chrome.new"),
          type: "button",
          onAction: handlers.onProjectsNew,
        },
      ],
      renderBody: relatedRecordsBody("Projects", "Account_Name"),
      emptyStateText: t("records.chrome.noRecords"),
    },
  ];
}

export const accountsRelatedLists = createAccountsRelatedLists({
  includeContactsPreview: true,
});
