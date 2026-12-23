import { english } from "@/i18n/catalogs";
import { attachmentsCard } from "../attachments-card";
import { connectedRecordsCard } from "../connected-records-card";
import { emailsCard } from "../emails/record-card";
import { relatedRecordsList } from "../inventory/related-lists";
import { notesCardBody, openNotesComposer } from "../notes-card";
import { parentActivitiesBody } from "../parent-activity-cards";
import type { RelatedListDefinition, RelatedListRailChromeDefinition } from "../types";

/**
 * Related lists in the reference order; Open / Closed Activities fold the task, meeting and call
 * lists. Review Processes, Locking Information and Checklists stay out.
 */
export const quotesRelatedListRail: RelatedListRailChromeDefinition = {
  organizeAriaLabel: "Organize Quotes Details",
  linksGroup: {
    title: english.metadata.relatedLists.links,
    addLink: { id: "add-link", label: english.metadata.relatedLists.addLink, moduleKey: "M11" },
  },
};

export const quotesRelatedLists: readonly RelatedListDefinition[] = [
  {
    id: "notes",
    renderBody: notesCardBody("Quotes"),
    railAction: { id: "notes-add", label: english.common.actions.add, onAction: openNotesComposer },
    title: english.metadata.relatedLists.notes,
    moduleKey: "M2",
    order: 1,
    targetId: "related-list-notes",
    emptyStateText: english.records.chrome.noRecords,
  },
  {
    id: "connected-records",
    renderCard: connectedRecordsCard("Quotes"),
    title: english.metadata.relatedLists.connectedRecords,
    moduleKey: "P3",
    order: 1.2,
    targetId: "related-list-connected-records",
    emptyStateText: english.records.chrome.noRecords,
  },
  relatedRecordsList("Sales_Orders", "Quote_Name", 1.5),
  {
    id: "attachments",
    renderCard: attachmentsCard("Quotes"),
    title: english.metadata.relatedLists.attachments,
    moduleKey: "M8",
    order: 2,
    targetId: "related-list-attachments",
    upperControls: [
      { id: "attach", label: english.records.attachments.attach, type: "split-button" },
    ],
    emptyStateText: english.records.chrome.noAttachment,
  },
  {
    id: "open-activities",
    renderBody: parentActivitiesBody("Quotes", "open"),
    title: english.metadata.relatedLists.openActivities,
    moduleKey: "M5",
    order: 3,
    targetId: "related-list-open-activities",
    upperControls: [
      {
        id: "add-new",
        label: english.records.chrome.addNew,
        type: "split-button",
        moduleKey: "M5",
      },
    ],
    emptyStateText: english.records.chrome.noRecords,
  },
  {
    id: "closed-activities",
    renderBody: parentActivitiesBody("Quotes", "closed"),
    title: english.metadata.relatedLists.closedActivities,
    moduleKey: "M5",
    order: 4,
    targetId: "related-list-closed-activities",
    emptyStateText: english.records.chrome.noRecords,
  },
  {
    id: "emails",
    renderCard: emailsCard("Quotes"),
    title: english.metadata.relatedLists.emails,
    moduleKey: "M10",
    order: 5,
    targetId: "related-list-emails",
    emptyStateText: english.records.chrome.noRecords,
  },
];
