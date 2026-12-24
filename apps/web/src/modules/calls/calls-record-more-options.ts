import type { RecordMenuGroup } from "@/components/records/detail/record-header";
import { withPrintPreviewAction } from "@/components/records/print/print-preview-menu";
import type { ModuleKey } from "@/components/ui/later-module";
import { english } from "@/i18n/catalogs";

export const CALLS_DELETE_CONFIRM_TITLE = "Delete Call";
export const CALLS_DELETE_CONFIRM_MESSAGE = "Are you sure you want to delete this Call?";

type Handlers = {
  onEdit: () => void;
  onDelete: () => void;
  onPrintPreview?: () => void;
};
type Row = { id: string; label: string; handler?: keyof Handlers; laterModule?: ModuleKey };

/** Five rows; one separator follows Delete (CD-07.1–CD-07.5). */
export const CALLS_RECORD_MORE_OPTIONS_GROUPS: readonly {
  id: string;
  items: readonly Row[];
}[] = [
  {
    id: "calls-more-primary",
    items: [
      { id: "edit", label: english.common.actions.edit, handler: "onEdit" },
      { id: "share", label: english.records.chrome.shareRecord, laterModule: "M11" },
      { id: "delete", label: english.records.chrome.deleteRecord, handler: "onDelete" },
    ],
  },
  {
    id: "calls-more-secondary",
    items: [
      { id: "print-preview", label: english.records.actions.printPreview, laterModule: "M6" },
      { id: "send-email", label: english.records.actions.sendEmail },
    ],
  },
];

export function buildCallsRecordMoreMenuGroups(handlers: Handlers): RecordMenuGroup[] {
  const groups = CALLS_RECORD_MORE_OPTIONS_GROUPS.map((group) => ({
    id: group.id,
    items: group.items.map(({ handler, ...row }) => ({
      ...row,
      ...(handler ? { onAction: handlers[handler] } : {}),
    })),
  }));
  return withPrintPreviewAction(groups, handlers.onPrintPreview);
}
