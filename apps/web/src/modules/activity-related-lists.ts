import { english } from "@/i18n/catalogs";
import { attachmentsCard } from "./attachments-card";
import { notesCardBody, openNotesComposer } from "./notes-card";
import type { RelatedListDefinition, RelatedListRailChromeDefinition } from "./types";

/** Cards under the details of a task, meeting or call. */
export const activityRelatedLists = (
  module: "Tasks" | "Events" | "Calls",
): readonly RelatedListDefinition[] => [
  {
    id: "notes",
    renderBody: notesCardBody(module),
    railAction: { id: "notes-add", label: english.common.actions.add, onAction: openNotesComposer },
    title: english.metadata.relatedLists.notes,
    moduleKey: "M2",
    order: 1,
    targetId: "related-list-notes",
    emptyStateText: english.records.chrome.noRecords,
  },
  {
    id: "attachments",
    renderCard: attachmentsCard(module),
    title: english.metadata.relatedLists.attachments,
    moduleKey: "M8",
    order: 2,
    targetId: "related-list-attachments",
    upperControls: [
      { id: "attach", label: english.records.attachments.attach, type: "split-button" },
    ],
    emptyStateText: english.records.chrome.noAttachment,
  },
];

/** The list of these cards beside the page, with the links of the module under it. */
export const activityRail = (singular: string): RelatedListRailChromeDefinition => ({
  organizeAriaLabel: `Organize ${singular} Details`,
  linksGroup: {
    title: english.metadata.relatedLists.links,
    addLink: { id: "add-link", label: english.metadata.relatedLists.addLink, moduleKey: "M11" },
  },
});
