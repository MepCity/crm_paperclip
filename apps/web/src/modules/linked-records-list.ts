import type { ModuleApiName } from "@crm/core/records";
import { createElement } from "react";
import { LinkedRecordsCard } from "@/components/records/links/linked-records-card";
import type { RelatedListDefinition } from "./types";

/** Related list of the records of one module that are linked many-to-many to the open record. */
export function linkedRecordsList(
  module: ModuleApiName,
  related: ModuleApiName,
  order: number,
): RelatedListDefinition {
  const id = related.toLowerCase();
  return {
    id,
    title: related.replace("_", " "),
    moduleKey: "P2",
    order,
    targetId: `related-list-${id}`,
    linkedModule: related,
    renderCard: ({ record, recordPath, definition }) =>
      record
        ? createElement(LinkedRecordsCard, {
            module,
            related,
            record,
            title: definition.title,
            targetId: definition.targetId,
            recordPath: (recordId) => recordPath(related, recordId),
          })
        : undefined,
    emptyStateText: "No records found",
  };
}
