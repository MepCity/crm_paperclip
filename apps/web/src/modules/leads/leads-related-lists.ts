import { createElement } from "react";
import { AdAttributionCardBody } from "@/components/records/ads/ad-attribution-card-body";
import { CadencesCardBody } from "@/components/records/cadences/cadences-card-body";
import { campaignsCardBody } from "@/components/records/campaigns/campaigns-card";
import { JourneysCardBody } from "@/components/records/journeys/journeys-card-body";
import { WebformUsageCardBody } from "@/components/records/webforms/webform-usage-card-body";
import { Icons } from "@/components/ui/icon";
import { attachmentsCard } from "../attachments-card";
import { connectedRecordsCard } from "../connected-records-card";
import { emailsCard } from "../emails/record-card";
import { linkedRecordsList } from "../linked-records-list";
import { notesCardBody } from "../notes-card";
import { parentActivitiesBody } from "../parent-activity-cards";
import { SocialRecordCardBody } from "../social/social-record-card";
import type { RelatedListDefinition } from "../types";
import { type CrmTranslate, englishCrm } from "./crm-i18n";

export interface LeadsRelatedListBadges {
  openActivities?: number;
  closedActivities?: number;
  campaigns?: number;
}

export interface LeadsRelatedListHandlers {
  onAddCampaigns?: () => void;
}

function badgeValue(count: number | undefined): number | undefined {
  return count !== undefined && count > 0 ? count : undefined;
}

function viewControls(suffix: "open" | "closed", t: CrmTranslate) {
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

export function createLeadsRelatedLists(
  badges: LeadsRelatedListBadges = {},
  handlers: LeadsRelatedListHandlers = {},
  t: CrmTranslate = englishCrm,
): readonly RelatedListDefinition[] {
  return [
    {
      id: "notes",
      renderBody: notesCardBody("Leads"),
      title: t("metadata.relatedLists.notes"),
      moduleKey: "M2",
      order: 0,
      targetId: "related-list-notes",
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "connected-records",
      renderCard: connectedRecordsCard("Leads"),
      title: t("metadata.relatedLists.connectedRecords"),
      moduleKey: "P3",
      order: 1,
      targetId: "related-list-connected-records",
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "cadences",
      renderBody: ({ record }) =>
        record
          ? createElement(CadencesCardBody, { module: "Leads", recordId: record.id })
          : undefined,
      title: t("metadata.relatedLists.cadences"),
      moduleKey: "M2",
      order: 2,
      targetId: "related-list-cadences",
      railAction: {
        id: "cadences-enroll",
        label: t("crm.related.enroll"),
        moduleKey: "M2",
      },
      upperControls: [
        {
          id: "enroll",
          label: t("crm.related.enroll"),
          type: "button",
          moduleKey: "M2",
        },
      ],
    },
    {
      id: "attachments",
      renderCard: attachmentsCard("Leads"),
      title: t("metadata.relatedLists.attachments"),
      moduleKey: "M6",
      order: 3,
      targetId: "related-list-attachments",
      upperControls: [
        { id: "attach", label: t("crm.related.attach"), type: "split-button", moduleKey: "M6" },
      ],
      emptyStateText: t("records.chrome.noAttachment"),
    },
    linkedRecordsList("Leads", "Products", 4),
    {
      id: "open-activities",
      renderBody: parentActivitiesBody("Leads", "open"),
      title: t("metadata.relatedLists.openActivities"),
      moduleKey: "M5",
      order: 5,
      targetId: "related-list-open-activities",
      countBadge: badgeValue(badges.openActivities),
      upperControls: [
        { id: "add-new", label: t("records.chrome.addNew"), type: "split-button", moduleKey: "M5" },
        ...viewControls("open", t),
      ],
    },
    {
      id: "closed-activities",
      renderBody: parentActivitiesBody("Leads", "closed"),
      title: t("metadata.relatedLists.closedActivities"),
      moduleKey: "M5",
      order: 6,
      targetId: "related-list-closed-activities",
      countBadge: badgeValue(badges.closedActivities),
      upperControls: [...viewControls("closed", t)],
    },
    {
      id: "invited-meetings",
      title: t("metadata.relatedLists.invitedMeetings"),
      moduleKey: "M5",
      order: 7,
      targetId: "related-list-invited-meetings",
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "emails",
      renderCard: emailsCard("Leads"),
      title: t("metadata.relatedLists.emails"),
      moduleKey: "M10",
      order: 8,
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
      id: "campaigns",
      renderBody: ({ record, recordPath }) =>
        record
          ? campaignsCardBody("Leads", record.id, (id) => recordPath("Campaigns", id))
          : undefined,
      title: t("metadata.relatedLists.campaigns"),
      // The card is live; "M2" keeps the rail entry and controls unlocked.
      moduleKey: "M2",
      order: 9,
      targetId: "related-list-campaigns",
      countBadge: badgeValue(badges.campaigns),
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
      renderBody: () => createElement(SocialRecordCardBody),
      title: t("metadata.relatedLists.social"),
      moduleKey: "M2",
      order: 10,
      targetId: "related-list-social",
    },
    {
      id: "voice-of-the-customer",
      title: t("crm.related.voiceOfCustomer"),
      moduleKey: "P3",
      order: 11,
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
      renderBody: ({ record }) =>
        record
          ? createElement(WebformUsageCardBody, { module: "Leads", recordId: record.id })
          : undefined,
      title: t("metadata.relatedLists.webformUsage"),
      moduleKey: "M2",
      order: 12,
      onlyWhenUsed: true,
      targetId: "related-list-webform-usage",
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "journeys",
      renderBody: ({ record }) =>
        record
          ? createElement(JourneysCardBody, { module: "Leads", recordId: record.id })
          : undefined,
      title: t("crm.related.journeys"),
      moduleKey: "M2",
      order: 13,
      onlyWhenUsed: true,
      targetId: "related-list-journeys",
      emptyStateText: t("records.chrome.noRecords"),
    },
    {
      id: "ad-attribution",
      renderBody: ({ record }) =>
        record
          ? createElement(AdAttributionCardBody, { module: "Leads", recordId: record.id })
          : undefined,
      title: t("crm.related.adAttribution"),
      moduleKey: "M2",
      order: 14,
      onlyWhenUsed: true,
      targetId: "related-list-ad-attribution",
      emptyStateText: t("records.chrome.noRecords"),
    },
  ];
}
