import type { ModuleMetadata } from "@crm/core/records";
import { moduleEntry } from "@/modules/directory";
import { linkedFieldList } from "@/modules/linked-records-list";
import type { RelatedListDefinition } from "@/modules/types";
import { PicklistHistoryCardBody } from "./deal-stage-history-card-body";

/** Adds picklist history, under the notes, and the organization's linked lists, at the end. */
export function metadataRelatedLists(
  apiName: string,
  lists: readonly RelatedListDefinition[],
  metadata?: ModuleMetadata,
): RelatedListDefinition[] {
  if (!metadata) return [...lists];
  const history = metadata.picklistHistoryLists ?? [];
  const stage = history.find(({ module }) => module === "DealHistory");
  const showStage = metadata.fields.some(
    (field) => field.apiName === "Stage" && field.masked?.open !== false,
  );
  const own = lists
    .filter((list) => list.id !== "stage-history" || showStage)
    .map((list) =>
      stage && list.id === "stage-history"
        ? { ...list, title: stage.label, typedTitle: true }
        : list,
    );
  const linked = metadata.linkedLists ?? [];
  const afterNotes = own.findIndex(({ id }) => id === "notes") + 1;
  const historyLists = history
    .filter(({ module }) => module !== "DealHistory")
    .map(
      ({ module, label, parentField }, index): RelatedListDefinition => ({
        id: module,
        title: label,
        typedTitle: true,
        moduleKey: "P3",
        order: afterNotes + index,
        targetId: `related-list-${module}`,
        emptyStateText: "",
        renderBody: ({ record }) =>
          record ? (
            <PicklistHistoryCardBody
              module={module}
              parentModule={apiName}
              parentId={record.id}
              parentField={parentField}
            />
          ) : null,
      }),
    );
  return [
    ...own.slice(0, afterNotes),
    ...historyLists,
    ...own.slice(afterNotes),
    ...linked.map((list, index) =>
      linkedFieldList(
        apiName,
        list,
        own.length + index,
        moduleEntry(list.module)?.list.linkField ?? "id",
        metadata.linkedListDefaultColumns,
      ),
    ),
  ];
}
