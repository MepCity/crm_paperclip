import { english } from "@/i18n/catalogs";
import { attachmentsCard } from "./attachments-card";
import { notesCardBody } from "./notes-card";
import type { RelatedListDefinition } from "./types";

/** Cards under the details of a task, meeting or call; the reference shows no attachments on calls. */
export function activityRelatedLists(
  module: "Tasks" | "Events" | "Calls",
): readonly RelatedListDefinition[] {
  const notes: RelatedListDefinition = {
    id: "notes",
    renderBody: notesCardBody(module),
    title: english.metadata.relatedLists.notes,
    moduleKey: "M2",
    order: 1,
    targetId: "related-list-notes",
    emptyStateText: english.records.chrome.noRecords,
  };
  if (module === "Calls") return [notes];
  return [
    notes,
    {
      id: "attachments",
      renderCard: attachmentsCard(module),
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
}
