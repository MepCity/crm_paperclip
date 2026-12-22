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
    title: "Notes",
    moduleKey: "M2",
    order: 1,
    targetId: "related-list-notes",
    emptyStateText: "No records found",
  };
  if (module === "Calls") return [notes];
  return [
    notes,
    {
      id: "attachments",
      renderCard: attachmentsCard(module),
      title: "Attachments",
      moduleKey: "M8",
      order: 3,
      targetId: "related-list-attachments",
      upperControls: [{ id: "attach", label: "Attach", type: "split-button" }],
      emptyStateText: "No Attachment",
    },
  ];
}
