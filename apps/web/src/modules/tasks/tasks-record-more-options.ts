import type { RecordMenuGroup } from "@/components/records/detail/record-header";
import { withPrintPreviewAction } from "@/components/records/print/print-preview-menu";
import type { ModuleKey } from "@/components/ui/later-module";
import { english } from "@/i18n/catalogs";

export const TASKS_DELETE_CONFIRM_TITLE = "Delete Task";
export const TASKS_DELETE_CONFIRM_MESSAGE = "Are you sure you want to delete this Task?";

type Handlers = {
  onClone: () => void;
  onDelete: () => void;
  onPrintPreview?: () => void;
  onFindMergeDuplicates?: () => void;
};
type Row = { id: string; label: string; handler?: keyof Handlers; laterModule?: ModuleKey };

/** Seven rows; separators follow Delete and Print Preview (TD-07.1–TD-07.7). */
export const TASKS_RECORD_MORE_OPTIONS_GROUPS: readonly {
  id: string;
  items: readonly Row[];
}[] = [
  {
    id: "tasks-more-primary",
    items: [
      { id: "clone", label: english.records.chrome.cloneRecord, handler: "onClone" },
      { id: "share", label: english.records.chrome.shareRecord, laterModule: "M11" },
      { id: "delete", label: english.records.chrome.deleteRecord, handler: "onDelete" },
    ],
  },
  {
    id: "tasks-more-print",
    items: [
      { id: "print-preview", label: english.records.actions.printPreview, laterModule: "M6" },
    ],
  },
  {
    id: "tasks-more-automation",
    items: [
      {
        id: "customize-business-card",
        label: english.records.chrome.customizeBusinessCard,
        laterModule: "M11",
      },
      {
        id: "organize-task-details",
        label: english.work.labels.organizeTaskDetails,
        laterModule: "M11",
      },
      { id: "create-button", label: english.records.chrome.createButton, laterModule: "M11" },
    ],
  },
];

export function buildTasksRecordMoreMenuGroups(handlers: Handlers): RecordMenuGroup[] {
  const groups = TASKS_RECORD_MORE_OPTIONS_GROUPS.map((group) => ({
    id: group.id,
    items: group.items.map(({ handler, ...row }) => ({
      ...row,
      ...(handler ? { onAction: handlers[handler] } : {}),
    })),
  }));
  return withPrintPreviewAction(groups, handlers.onPrintPreview);
}
