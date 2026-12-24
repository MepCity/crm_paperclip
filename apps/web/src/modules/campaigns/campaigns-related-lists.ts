import { createElement } from "react";
import { CampaignChildCampaignsCardBody } from "@/components/records/detail/campaign-child-campaigns-card-body";
import { CampaignMembersCardBody } from "@/components/records/detail/campaign-members-card-body";
import { RelatedDealsCardBody } from "@/components/records/detail/related-deals-card-body";
import { Icons } from "@/components/ui/icon";
import { type MessageKey, type MessageValues, translator } from "@/i18n/catalogs";
import { attachmentsCard } from "../attachments-card";
import { connectedRecordsCard } from "../connected-records-card";
import { notesCardBody, openNotesComposer } from "../notes-card";
import { parentActivitiesBody } from "../parent-activity-cards";
import type {
  RelatedListActivityColumnDefinition,
  RelatedListDefinition,
  RelatedListRailChromeDefinition,
  RelatedListTableRowDefinition,
} from "../types";

/**
 * Provisional rule (MEP-812, MEP-813): the rail follows the service `related_lists` order and
 * visibility. Open / Closed Calls, Tasks and Meetings fold into the two activity cards
 * the way Accounts draws them; Locking Information and Checklists have no Accounts
 * counterpart and stay hidden.
 * Lower half (MEP-813):
 * - GK-5: Leads and Contacts cards show campaign membership with Member Status, Email and Phone.
 * - GK-6: Deals card shows matching deals where Campaign_Source == this campaign.
 * - GK-7: Child Campaigns card shows campaigns where Parent_Campaign == this campaign.
 * - GK-8: Notes, Attachments, Open/Closed Activities, Connected Records follow Accounts behaviour.
 */
/** Interface-language lookup; the static definitions use English. */
export type CampaignsTranslate = (key: MessageKey, values?: MessageValues) => string;
const englishText: CampaignsTranslate = translator("en");

export function buildCampaignsRelatedListRail(
  t: CampaignsTranslate = englishText,
): RelatedListRailChromeDefinition {
  return {
    organizeAriaLabel: t("setup.campaigns.organizeDetails"),
    linksGroup: {
      title: t("metadata.relatedLists.links"),
      addLink: { id: "add-link", label: t("metadata.relatedLists.addLink"), moduleKey: "M11" },
    },
  };
}

export const campaignsRelatedListRail = buildCampaignsRelatedListRail();

function leadsTableColumns(t: CampaignsTranslate) {
  return [
    { id: "leadName", cellKind: "recordLink", label: t("metadata.fields.Lead_Name") },
    { id: "memberStatus", label: t("metadata.fields.Member_Status") },
    { id: "email", cellKind: "emailLink", label: t("metadata.fields.Email") },
    { id: "phone", cellKind: "phoneAction", label: t("metadata.fields.Phone") },
  ] as const;
}

function contactsTableColumns(t: CampaignsTranslate) {
  return [
    { id: "contactName", cellKind: "recordLink", label: t("metadata.fields.Contact_Name") },
    { id: "memberStatus", label: t("metadata.fields.Member_Status") },
    { id: "email", cellKind: "emailLink", label: t("metadata.fields.Email") },
    { id: "phone", cellKind: "phoneAction", label: t("metadata.fields.Phone") },
  ] as const;
}

function childCampaignsTableColumns(t: CampaignsTranslate) {
  return [
    { id: "campaignName", cellKind: "recordLink", label: t("metadata.fields.Campaign_Name") },
    { id: "type", label: t("metadata.fields.Type") },
    { id: "status", label: t("metadata.fields.Status") },
    { id: "startDate", label: t("metadata.fields.Start_Date") },
    { id: "endDate", label: t("metadata.fields.End_Date") },
    { id: "campaignOwner", label: t("metadata.fields.Campaign_Owner") },
  ] as const;
}

export const campaignsLeadsTableColumns = leadsTableColumns(englishText);
export const campaignsContactsTableColumns = contactsTableColumns(englishText);
export const campaignsChildCampaignsTableColumns = childCampaignsTableColumns(englishText);

export const campaignsLeadsTablePreviewRows: readonly RelatedListTableRowDefinition[] = [
  {
    id: "preview-lead-1",
    cells: {
      leadName: "Example Lead",
      memberStatus: "Planned",
      email: "lead@example.org",
      phone: "555-0100",
    },
    recordLink: { href: "#preview-lead-1" },
    emailLink: { href: "mailto:lead@example.org" },
    phoneAction: { moduleKey: "M5" },
  },
];

export const campaignsContactsTablePreviewRows: readonly RelatedListTableRowDefinition[] = [
  {
    id: "preview-contact-1",
    cells: {
      contactName: "Example Contact",
      memberStatus: "Sent",
      email: "contact@example.org",
      phone: "555-0200",
    },
    recordLink: { href: "#preview-contact-1" },
    emailLink: { href: "mailto:contact@example.org" },
    phoneAction: { moduleKey: "M5" },
  },
];

export const campaignsChildCampaignsTablePreviewRows: readonly RelatedListTableRowDefinition[] = [
  {
    id: "preview-child-1",
    cells: {
      campaignName: "Example Child Campaign",
      type: "Webinar",
      status: "Active",
      startDate: "2026-01-15",
      endDate: "2026-01-17",
      campaignOwner: "Alex Morgan",
    },
    recordLink: { href: "#preview-child-1" },
  },
];

export interface CampaignsRelatedListHandlers {
  onDealsAssign?: () => void;
  onDealsNew?: () => void;
  onChildCampaignNew?: () => void;
}

export type CampaignsRelatedListBadges = {
  notes?: number;
  leads?: number;
  contacts?: number;
  deals?: number;
  childCampaigns?: number;
  openActivities?: number;
  closedActivities?: number;
};

export type CreateCampaignsRelatedListsOptions = {
  /** Interface-language lookup; English when omitted. */
  t?: CampaignsTranslate;
  handlers?: CampaignsRelatedListHandlers;
  badges?: CampaignsRelatedListBadges;
  includePreview?: boolean;
};

function badgeValue(count: number | undefined): number | undefined {
  return count !== undefined && count > 0 ? count : undefined;
}

function activityCount(
  columns: readonly RelatedListActivityColumnDefinition[],
  supplied: number | undefined,
): number | undefined {
  return supplied ?? columns.reduce((total, column) => total + column.count, 0);
}

function activityColumns(
  prefix: "open" | "closed",
  t: CampaignsTranslate,
): readonly RelatedListActivityColumnDefinition[] {
  const open = prefix === "open";
  return [
    {
      id: `${prefix}-tasks`,
      title: t(open ? "records.chrome.openTasks" : "records.chrome.closedTasks"),
      count: 0,
      emptyText: t("records.chrome.noRecords"),
      icon: Icons.check,
    },
    {
      id: `${prefix}-meetings`,
      title: t(open ? "records.chrome.openMeetings" : "records.chrome.closedMeetings"),
      count: 0,
      emptyText: t("records.chrome.noRecords"),
      icon: Icons.calendar,
    },
  ];
}

function viewControls(suffix: "open" | "closed", t: CampaignsTranslate) {
  return [
    {
      id: `column-view-${suffix}`,
      label: t("records.chrome.columnView"),
      type: "select",
      moduleKey: "M5",
    },
    {
      id: `table-plus-${suffix}`,
      label: t("crm.related.customize"),
      type: "icon-button",
      moduleKey: "M11",
      icon: Icons.tablePlus,
    },
    {
      id: `expand-${suffix}`,
      label: t("crm.related.expand"),
      type: "icon-button",
      moduleKey: "M5",
      icon: Icons.diagonalExpand,
    },
  ] as const;
}

export function createCampaignsRelatedLists(
  options: CreateCampaignsRelatedListsOptions = {},
): readonly RelatedListDefinition[] {
  const { handlers = {}, badges = {}, includePreview = false, t = englishText } = options;

  const openActivityColumns = activityColumns("open", t);
  const closedActivityColumns = activityColumns("closed", t);

  const openActivitiesBadge = badgeValue(activityCount(openActivityColumns, badges.openActivities));
  const closedActivitiesBadge = badgeValue(
    activityCount(closedActivityColumns, badges.closedActivities),
  );

  return [
    {
      id: "connected-records",
      renderCard: connectedRecordsCard("Campaigns"),
      title: t("metadata.relatedLists.connectedRecords"),
      moduleKey: "P3",
      order: 1,
      targetId: "related-list-connected-records",
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "notes",
      renderBody: notesCardBody("Campaigns"),
      title: t("metadata.relatedLists.notes"),
      moduleKey: "M2",
      order: 2,
      targetId: "related-list-notes",
      countBadge: badgeValue(badges.notes),
      railAction: { id: "notes-add", label: t("common.actions.add"), onAction: openNotesComposer },
      notesShowMore: true,
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "child-campaigns",
      renderBody: ({ record, recordPath, definition }) =>
        record && !definition.tablePreviewRows?.length
          ? createElement(CampaignChildCampaignsCardBody, {
              parentRecord: record,
              campaignRecordPath: (id) => recordPath("Campaigns", id),
            })
          : undefined,
      title: t("metadata.relatedLists.childCampaigns"),
      moduleKey: "M7",
      order: 3,
      targetId: "related-list-child-campaigns",
      countBadge: badgeValue(badges.childCampaigns),
      tableColumns: [...childCampaignsTableColumns(t)],
      ...(includePreview ? { tablePreviewRows: campaignsChildCampaignsTablePreviewRows } : {}),
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "open-activities",
      renderBody: parentActivitiesBody("Campaigns", "open"),
      title: t("metadata.relatedLists.openActivities"),
      moduleKey: "M5",
      order: 6,
      targetId: "related-list-open-activities",
      countBadge: openActivitiesBadge,
      upperControls: [
        { id: "add-new", label: t("records.chrome.addNew"), type: "split-button" },
        ...viewControls("open", t),
      ],
      activityColumns: openActivityColumns,
    },
    {
      id: "attachments",
      renderCard: attachmentsCard("Campaigns"),
      title: t("metadata.relatedLists.attachments"),
      moduleKey: "M6",
      order: 9,
      targetId: "related-list-attachments",
      upperControls: [
        { id: "attach", label: t("crm.related.attach"), type: "split-button", moduleKey: "M6" },
      ],
      emptyStateText: t("records.chrome.noAttachment"),
    },
    {
      id: "closed-activities",
      renderBody: parentActivitiesBody("Campaigns", "closed"),
      title: t("metadata.relatedLists.closedActivities"),
      moduleKey: "M5",
      order: 10,
      targetId: "related-list-closed-activities",
      countBadge: closedActivitiesBadge,
      upperControls: [...viewControls("closed", t)],
      activityColumns: closedActivityColumns,
    },
    {
      id: "leads",
      renderBody: ({ record, recordPath, orgSlug, definition }) =>
        record && !definition.tablePreviewRows?.length
          ? createElement(CampaignMembersCardBody, {
              campaignRecord: record,
              memberKind: "Lead",
              recordPath,
              orgSlug,
            })
          : undefined,
      title: t("metadata.modules.Leads.plural"),
      moduleKey: "M2",
      order: 15,
      targetId: "related-list-leads",
      countBadge: badgeValue(badges.leads),
      tableColumns: [...leadsTableColumns(t)],
      ...(includePreview ? { tablePreviewRows: campaignsLeadsTablePreviewRows } : {}),
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "deals",
      renderBody: ({ record, recordPath, definition }) =>
        record
          ? createElement(RelatedDealsCardBody, {
              managerRecord: record,
              filterField: definition.recordFilterField ?? "Campaign_Source",
              dealRecordPath: (id) => recordPath("Deals", id),
            })
          : undefined,
      title: t("metadata.relatedLists.deals"),
      moduleKey: "M4",
      order: 16,
      targetId: "related-list-deals",
      countBadge: badgeValue(badges.deals),
      recordFilterField: "Campaign_Source",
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
      renderBody: ({ record, recordPath, orgSlug, definition }) =>
        record && !definition.tablePreviewRows?.length
          ? createElement(CampaignMembersCardBody, {
              campaignRecord: record,
              memberKind: "Contact",
              recordPath,
              orgSlug,
            })
          : undefined,
      title: t("metadata.relatedLists.contacts"),
      moduleKey: "M2",
      order: 17,
      targetId: "related-list-contacts",
      countBadge: badgeValue(badges.contacts),
      tableColumns: [...contactsTableColumns(t)],
      ...(includePreview ? { tablePreviewRows: campaignsContactsTablePreviewRows } : {}),
      emptyStateText: t("records.chrome.noRecords"),
    },
  ];
}

export const campaignsRelatedLists = createCampaignsRelatedLists({
  includePreview: false,
});
