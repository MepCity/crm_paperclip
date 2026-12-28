import { type LinkedList, linkedListName, type ModuleApiName } from "@crm/core/records";
import { linkedRelatedListId } from "@crm/core/records/related-list-ids";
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

/** Related list that a multi-select lookup of another module puts on the page of a linked record. */
export function linkedFieldList(
  module: ModuleApiName,
  { module: related, field, label }: LinkedList,
  order: number,
  /** Field with the name of the listed records. */
  nameField: string,
  defaultViewColumns?: readonly string[],
): RelatedListDefinition {
  const list = linkedListName(related, field);
  const id = linkedRelatedListId(related, field);
  return {
    id,
    title: label,
    typedTitle: true,
    moduleKey: "P2",
    order,
    targetId: `related-list-${id}`,
    linkedModule: related,
    linkedList: list,
    columnModule: related,
    renderCard: ({ record, recordPath, definition }) =>
      record
        ? createElement(LinkedRecordsCard, {
            ...{ module, related, list, nameField, record },
            lookup: { field, defaultView: defaultViewColumns },
            title: definition.title,
            targetId: definition.targetId,
            recordPath: (recordId) => recordPath(related, recordId),
          })
        : undefined,
    emptyStateText: "No records found",
  };
}
