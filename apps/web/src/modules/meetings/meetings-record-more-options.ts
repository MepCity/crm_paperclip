import type { RecordMenuGroup } from "@/components/records/detail/record-header";
import { withPrintPreviewAction } from "@/components/records/print/print-preview-menu";
import type { ModuleKey } from "@/components/ui/later-module";
import { english } from "@/i18n/catalogs";

export const MEETINGS_DELETE_CONFIRM_TITLE = "Delete Meeting";
export const MEETINGS_DELETE_CONFIRM_MESSAGE = "Are you sure you want to delete this Meeting?";

type Handlers = {
  onClone: () => void;
  onDelete: () => void;
  onPrintPreview?: () => void;
  onFindMergeDuplicates?: () => void;
};
type Row = { id: string; label: string; handler?: keyof Handlers; laterModule?: ModuleKey };

/** Six rows; separators follow Delete and Export Meeting (MD-07.1–MD-07.6). */
export const MEETINGS_RECORD_MORE_OPTIONS_GROUPS: readonly {
  id: string;
  items: readonly Row[];
}[] = [
  {
    id: "meetings-more-primary",
    items: [
      { id: "clone", label: english.records.chrome.cloneRecord, handler: "onClone" },
      { id: "share", label: english.records.chrome.shareRecord, laterModule: "M11" },
      { id: "delete", label: english.records.chrome.deleteRecord, handler: "onDelete" },
    ],
  },
  {
    id: "meetings-more-print",
    items: [
      { id: "print-preview", label: english.records.actions.printPreview, laterModule: "M6" },
      { id: "export-meeting", label: english.work.labels.exportMeeting },
    ],
  },
  {
    id: "meetings-more-automation",
    items: [
      { id: "create-button", label: english.records.chrome.createButton, laterModule: "M11" },
    ],
  },
];

export function buildMeetingsRecordMoreMenuGroups(handlers: Handlers): RecordMenuGroup[] {
  const groups = MEETINGS_RECORD_MORE_OPTIONS_GROUPS.map((group) => ({
    id: group.id,
    items: group.items.map(({ handler, ...row }) => ({
      ...row,
      ...(handler ? { onAction: handlers[handler] } : {}),
    })),
  }));
  return withPrintPreviewAction(groups, handlers.onPrintPreview);
}
