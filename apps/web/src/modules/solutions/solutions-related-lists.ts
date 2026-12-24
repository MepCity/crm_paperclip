import { english } from "@/i18n/catalogs";
import { attachmentsCard } from "../attachments-card";
import { connectedRecordsCard } from "../connected-records-card";
import { notesCardBody, openNotesComposer } from "../notes-card";
import type { RelatedListDefinition, RelatedListRailChromeDefinition } from "../types";

/**
 * Provisional rule (MEP-863): the rail follows the service `related_lists` order and
 * visibility. Locking Information, Checklists and Review processes have no counterpart / stay hidden.
 * No activity, email or Cases ↔ Solutions cards are present (metadata has none).
 */
export const solutionsRelatedListRail: RelatedListRailChromeDefinition = {
  organizeAriaLabel: "Organize Solutions Details",
  linksGroup: {
    title: english.metadata.relatedLists.links,
    addLink: { id: "add-link", label: english.metadata.relatedLists.addLink, moduleKey: "M11" },
  },
};

export const solutionsRelatedLists: readonly RelatedListDefinition[] = [
  {
    id: "connected-records",
    renderCard: connectedRecordsCard("Solutions"),
    title: english.metadata.relatedLists.connectedRecords,
    moduleKey: "P3",
    order: 1,
    targetId: "related-list-connected-records",
    emptyStateText: english.records.chrome.noRecords,
  },
  {
    id: "notes",
    renderBody: notesCardBody("Solutions"),
    title: english.metadata.relatedLists.notes,
    moduleKey: "M2",
    order: 2,
    targetId: "related-list-notes",
    railAction: { id: "notes-add", label: english.common.actions.add, onAction: openNotesComposer },
    emptyStateText: english.records.chrome.noRecords,
  },
  {
    id: "attachments",
    renderCard: attachmentsCard("Solutions"),
    title: english.metadata.relatedLists.attachments,
    moduleKey: "M8",
    order: 3,
    targetId: "related-list-attachments",
    upperControls: [
      { id: "attach", label: english.records.attachments.attach, type: "split-button" },
    ],
    emptyStateText: english.records.chrome.noAttachment,
  },
];
