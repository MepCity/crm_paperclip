import { english } from "@/i18n/catalogs";
import { attachmentsCard } from "../attachments-card";
import { relatedRecordsList } from "../inventory/related-lists";
import { notesCardBody, openNotesComposer } from "../notes-card";
import { parentActivitiesBody } from "../parent-activity-cards";
import type { RelatedListDefinition, RelatedListRailChromeDefinition } from "../types";

/**
 * Related lists with a backing feature (ADR 0016 section 9): Notes, Attachments, Tasks,
 * Events, Calls (Open / Closed Activities) and Emails. Cards are drawn generically until
 * the server-side parent-module support for Quotes lands; Review Processes, Locking
 * Information, Checklists and the history lists stay out.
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
    title: english.metadata.relatedLists.emails,
    moduleKey: "M10",
    order: 5,
    targetId: "related-list-emails",
    emptyStateText: english.records.chrome.noRecords,
  },
];
