import { createElement } from "react";
import {
  WEBFORM_USAGE_TITLE,
  WebformUsageCardBody,
} from "@/components/records/webforms/webform-usage-card-body";
import { Icons } from "@/components/ui/icon";
import { english } from "@/i18n/catalogs";
import { attachmentsCard } from "../attachments-card";
import { connectedRecordsCard } from "../connected-records-card";
import { notesCardBody, openNotesComposer } from "../notes-card";
import { parentActivitiesBody } from "../parent-activity-cards";
import type {
  RelatedListActivityColumnDefinition,
  RelatedListDefinition,
  RelatedListRailChromeDefinition,
} from "../types";

/**
 * Provisional rule (MEP-863): the rail follows the service `related_lists` order and
 * visibility. Open / Closed Calls, Tasks and Meetings fold into the two activity cards
 * the way Accounts draws them; Locking Information, Checklists, Mailing History and
 * Review processes have no counterpart / stay hidden.
 * No Cases ↔ Solutions card is added (metadata has none; CTO gate input).
 */
export const casesRelatedListRail: RelatedListRailChromeDefinition = {
  organizeAriaLabel: "Organize Cases Details",
  linksGroup: {
    title: english.metadata.relatedLists.links,
    addLink: { id: "add-link", label: english.metadata.relatedLists.addLink, moduleKey: "M11" },
  },
};

function activityColumns(
  prefix: "open" | "closed",
): readonly RelatedListActivityColumnDefinition[] {
  const word = prefix === "open" ? "Open" : "Closed";
  return [
    {
      id: `${prefix}-tasks`,
      title: `${word} Tasks`,
      count: 0,
      emptyText: english.records.chrome.noRecords,
      icon: Icons.check,
    },
    {
      id: `${prefix}-meetings`,
      title: `${word} Meetings`,
      count: 0,
      emptyText: english.records.chrome.noRecords,
      icon: Icons.calendar,
    },
  ];
}

function viewControls(suffix: "open" | "closed") {
  return [
    {
      id: `column-view-${suffix}`,
      label: english.records.chrome.columnView,
      type: "select",
      moduleKey: "M5",
    },
    {
      id: `table-plus-${suffix}`,
      label: english.work.labels.customize,
      type: "icon-button",
      moduleKey: "M11",
      icon: Icons.tablePlus,
    },
    {
      id: `expand-${suffix}`,
      label: english.work.labels.expand,
      type: "icon-button",
      moduleKey: "M5",
      icon: Icons.diagonalExpand,
    },
  ] as const;
}

export const casesRelatedLists: readonly RelatedListDefinition[] = [
  {
    id: "connected-records",
    renderCard: connectedRecordsCard("Cases"),
    title: english.metadata.relatedLists.connectedRecords,
    moduleKey: "P3",
    order: 1,
    targetId: "related-list-connected-records",
    emptyStateText: english.records.chrome.noRecords,
  },
  {
    id: "notes",
    renderBody: notesCardBody("Cases"),
    title: english.metadata.relatedLists.notes,
    moduleKey: "M2",
    order: 2,
    targetId: "related-list-notes",
    railAction: { id: "notes-add", label: english.common.actions.add, onAction: openNotesComposer },
    emptyStateText: english.records.chrome.noRecords,
  },
  {
    id: "attachments",
    renderCard: attachmentsCard("Cases"),
    title: english.metadata.relatedLists.attachments,
    moduleKey: "M8",
    order: 4,
    targetId: "related-list-attachments",
    upperControls: [
      { id: "attach", label: english.records.attachments.attach, type: "split-button" },
    ],
    emptyStateText: english.records.chrome.noAttachment,
  },
  {
    id: "open-activities",
    renderBody: parentActivitiesBody("Cases", "open"),
    title: english.metadata.relatedLists.openActivities,
    moduleKey: "M5",
    order: 6,
    targetId: "related-list-open-activities",
    upperControls: [
      {
        id: "add-new",
        label: english.records.chrome.addNew,
        type: "split-button",
        moduleKey: "M5",
      },
      ...viewControls("open"),
    ],
    activityColumns: activityColumns("open"),
  },
  {
    id: "closed-activities",
    renderBody: parentActivitiesBody("Cases", "closed"),
    title: english.metadata.relatedLists.closedActivities,
    moduleKey: "M5",
    order: 11,
    targetId: "related-list-closed-activities",
    upperControls: [...viewControls("closed")],
    activityColumns: activityColumns("closed"),
  },
  {
    id: "emails",
    title: english.metadata.relatedLists.emails,
    moduleKey: "M10",
    order: 16,
    targetId: "related-list-emails",
    upperControls: [
      {
        id: "compose-email",
        label: english.modules.emails.composeEmail,
        type: "button",
        moduleKey: "M10",
      },
    ],
    subtabs: [
      { id: "mails", label: english.modules.emails.mails },
      { id: "drafts", label: english.records.chrome.drafts },
      { id: "scheduled", label: english.modules.emails.folderScheduled },
    ],
    subtabRowEndControl: {
      id: "sent-mail-source",
      label: english.modules.emails.folderSent,
      type: "select",
      moduleKey: "M10",
    },
    emptyStateText: english.records.chrome.noRecords,
  },
  {
    id: "webform-usage",
    onlyWhenUsed: true,
    renderBody: ({ record }) =>
      record
        ? createElement(WebformUsageCardBody, { module: "Cases", recordId: record.id })
        : undefined,
    title: WEBFORM_USAGE_TITLE,
    moduleKey: "M2",
    order: 20,
    targetId: "related-list-webform-usage",
    emptyStateText: english.records.chrome.noRecords,
  },
];
