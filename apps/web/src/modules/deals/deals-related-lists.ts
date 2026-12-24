import { createElement } from "react";
import { AdAttributionCardBody } from "@/components/records/ads/ad-attribution-card-body";
import { CadencesCardBody } from "@/components/records/cadences/cadences-card-body";
import { DealTeamCard } from "@/components/records/deal-team/deal-team-card";
import { ContactRolesCardBody } from "@/components/records/detail/contact-roles-card-body";
import { DealStageHistoryCardBody } from "@/components/records/detail/deal-stage-history-card-body";
import { RelatedCasesCardBody } from "@/components/records/detail/related-cases-card-body";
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
import type {
  RelatedListActivityColumnDefinition,
  RelatedListDefinition,
  RelatedListRailChromeDefinition,
  RelatedListTableColumnDefinition,
} from "../types";
import { DealsContactRolesCard } from "./contact-roles-dialog";
import { buildDealsRelatedListRail } from "./deals-detail-texts";

export const dealsRelatedListRail: RelatedListRailChromeDefinition =
  buildDealsRelatedListRail(englishCrm);

export type DealsRelatedListBadges = {
  stageHistory?: number;
  contactRoles?: number;
  openActivities?: number;
  closedActivities?: number;
};

export type DealsRelatedListHandlers = {
  onCasesNew?: () => void;
  onQuotesNew?: () => void;
  onInvoicesNew?: () => void;
  onSalesOrdersNew?: () => void;
  onProjectsNew?: () => void;
};

export type CreateDealsRelatedListsOptions = {
  /** Interface-language lookup; English when omitted. */
  t?: CrmTranslate;
  handlers?: DealsRelatedListHandlers;
  badges?: DealsRelatedListBadges;
  /** Whether the reader sees the team of the deal: team selling is on and not hidden from them. */
  dealTeam?: boolean;
};

function stageHistoryColumns(t: CrmTranslate): readonly RelatedListTableColumnDefinition[] {
  return [
    { id: "Stage", label: t("metadata.fields.Stage") },
    { id: "Amount", label: t("metadata.fields.Amount") },
    { id: "Probability", label: t("metadata.fields.Probability") },
    { id: "Expected_Revenue", label: t("metadata.fields.Expected_Revenue") },
    { id: "Closing_Date", label: t("metadata.fields.Closing_Date") },
    { id: "Stage_Duration_Calendar_Days", label: t("crm.related.stageDuration") },
    { id: "Modified_Time", label: t("metadata.fields.Modified_Time") },
    { id: "Modified_By", label: t("metadata.fields.Modified_By") },
  ];
}

function contactRolesColumns(t: CrmTranslate): readonly RelatedListTableColumnDefinition[] {
  return [
    { id: "contactName", label: t("metadata.fields.Contact_Name") },
    { id: "accountName", label: t("metadata.fields.Account_Name") },
    { id: "phone", label: t("metadata.fields.Phone") },
    { id: "email", label: t("metadata.fields.Email") },
    { id: "roleName", label: t("crm.related.roleName") },
  ];
}

/** DD-111: the reference prints a raw translation key in this slot; this is its meaning. */
export const DEALS_OPEN_ACTIVITIES_COLUMN_VIEW_LABEL = englishCrm("records.chrome.columnView");

/** DD-137: deal association scope selector (clipped in reference captures). */
export const DEALS_EMAILS_SCOPE_LABEL = englishCrm("crm.related.dealEmailsScope");

function badgeValue(count: number | undefined): number | undefined {
  return count !== undefined && count > 0 ? count : undefined;
}

function activityCount(
  columns: readonly RelatedListActivityColumnDefinition[],
  supplied: number | undefined,
): number | undefined {
  return supplied ?? columns.reduce((total, column) => total + column.count, 0);
}

/** Under the stage history; without an order of its own it stays there. */
const dealTeamList = (t: CrmTranslate): RelatedListDefinition => ({
  id: "deal-team",
  title: t("metadata.relatedLists.dealTeam"),
  moduleKey: "M4",
  order: 4.5,
  targetId: "related-list-deal-team",
  renderCard: ({ record }) =>
    record
      ? createElement(DealTeamCard, { record, targetId: "related-list-deal-team" })
      : undefined,
});

export function createDealsRelatedLists(
  options: CreateDealsRelatedListsOptions = {},
): readonly RelatedListDefinition[] {
  const { badges = {}, handlers = {}, dealTeam = false, t = englishCrm } = options;
  const stageHistoryBadge = badgeValue(badges.stageHistory);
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
      renderBody: notesCardBody("Deals"),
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
      renderCard: connectedRecordsCard("Deals"),
      title: t("metadata.relatedLists.connectedRecords"),
      moduleKey: "P3",
      order: 2,
      targetId: "related-list-connected-records",
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "attachments",
      renderCard: attachmentsCard("Deals"),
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
      id: "stage-history",
      renderBody: ({ record }) =>
        record ? createElement(DealStageHistoryCardBody, { dealId: record.id }) : undefined,
      title: t("metadata.relatedLists.stageHistory"),
      moduleKey: "M4",
      order: 4,
      targetId: "related-list-stage-history",
      countBadge: stageHistoryBadge,
      upperControls: [
        {
          id: "table-plus-stage-history",
          label: t("crm.related.customize"),
          type: "icon-button",
          moduleKey: "M11",
          icon: Icons.tablePlus,
        },
      ],
      tableColumns: stageHistoryColumns(t),
      emptyStateText: t("records.chrome.noRecords"),
    },
    ...(dealTeam ? [dealTeamList(t)] : []),
    {
      id: "competitors",
      title: t("metadata.relatedLists.competitors"),
      moduleKey: "P3",
      order: 5,
      targetId: "related-list-competitors",
      upperControls: [
        {
          id: "new-competitor",
          label: t("records.chrome.new"),
          type: "button",
          moduleKey: "P3",
        },
      ],
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "cadences",
      renderBody: ({ record }) =>
        record
          ? createElement(CadencesCardBody, { module: "Deals", recordId: record.id })
          : undefined,
      title: t("metadata.relatedLists.cadences"),
      moduleKey: "P3",
      order: 6,
      targetId: "related-list-cadences",
      railAction: {
        id: "cadences-add",
        label: t("common.actions.add"),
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
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "open-activities",
      renderBody: parentActivitiesBody("Deals", "open"),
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
      renderBody: parentActivitiesBody("Deals", "closed"),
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
    linkedRecordsList("Deals", "Products", 9),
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
              filterField: "Deal_Name",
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
      railAction: {
        id: "sales-orders-add",
        label: t("common.actions.add"),
        onAction: handlers.onSalesOrdersNew,
      },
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
      renderBody: relatedRecordsBody("Sales_Orders", "Deal_Name"),
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "contact-roles",
      renderCard: (context) =>
        context.record
          ? createElement(DealsContactRolesCard, {
              context: { ...context, record: context.record },
              definition: context.definition,
            })
          : undefined,
      renderBody: ({ record, recordPath }) =>
        record
          ? createElement(ContactRolesCardBody, {
              dealId: record.id,
              contactPath: (id) => recordPath("Contacts", id),
              accountPath: (id) => recordPath("Accounts", id),
            })
          : undefined,
      showEmptyTable: true,
      countBadge: badgeValue(badges.contactRoles),
      title: t("metadata.relatedLists.contactRoles"),
      moduleKey: "M2",
      order: 12,
      targetId: "related-list-contact-roles",
      upperControls: [
        {
          id: "add-contact-roles",
          label: t("crm.related.addContactRoles"),
          type: "button",
          moduleKey: "M2",
        },
        {
          id: "edit-all-contact-roles",
          label: t("crm.related.editAll"),
          type: "button",
          moduleKey: "M2",
        },
        {
          id: "table-plus-contact-roles",
          label: t("crm.related.customize"),
          type: "icon-button",
          moduleKey: "M11",
          icon: Icons.tablePlus,
        },
      ],
      tableColumns: contactRolesColumns(t),
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "emails",
      renderCard: emailsCard("Deals"),
      title: t("metadata.relatedLists.emails"),
      moduleKey: "M10",
      order: 13,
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
        id: "deal-email-scope",
        label: t("crm.related.dealEmailsScope"),
        type: "select",
        moduleKey: "M10",
      },
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "cases",
      renderBody: ({ record, recordPath }) =>
        record
          ? createElement(RelatedCasesCardBody, {
              managerRecord: record,
              filterField: "Deal_Name",
              caseRecordPath: (id) => recordPath("Cases", id),
            })
          : undefined,
      title: t("metadata.relatedLists.cases"),
      moduleKey: "M4",
      order: 14,
      targetId: "related-list-cases",
      upperControls: [
        {
          id: "assign-cases",
          label: t("records.chrome.assign"),
          type: "button",
          moduleKey: "M4",
        },
        {
          id: "new-case",
          label: t("records.chrome.new"),
          type: "button",
          moduleKey: "M4",
          onAction: handlers.onCasesNew,
        },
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
              filterField: "Deal_Name__s",
              columns: ["Subject", "Status", "Grand_Total", "Owner"],
              invoiceRecordPath: (id) => recordPath("Invoices", id),
            })
          : null,
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "journeys",
      onlyWhenUsed: true,
      renderBody: ({ record }) =>
        record
          ? createElement(JourneysCardBody, { module: "Deals", recordId: record.id })
          : undefined,
      title: t("crm.related.journeys"),
      moduleKey: "M2",
      order: 16,
      targetId: "related-list-journeys",
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "ad-attribution",
      onlyWhenUsed: true,
      renderBody: ({ record }) =>
        record
          ? createElement(AdAttributionCardBody, { module: "Deals", recordId: record.id })
          : undefined,
      title: t("crm.related.adAttribution"),
      moduleKey: "M2",
      order: 17,
      targetId: "related-list-ad-attribution",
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
      renderBody: relatedRecordsBody("Projects", "Deal_Name"),
      emptyStateText: t("records.chrome.noRecords"),
    },
  ];
}

export const dealsRelatedLists = createDealsRelatedLists();
