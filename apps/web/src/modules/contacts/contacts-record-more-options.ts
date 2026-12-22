import type { RecordMenuGroup } from "@/components/records/detail/record-header";
import { withPrintPreviewAction } from "@/components/records/print/print-preview-menu";
import type { ModuleKey } from "@/components/ui/later-module";
import type { MessageKey } from "@/i18n/catalogs";
import { type CrmTranslate, englishCrm } from "../leads/crm-i18n";

export const CONTACTS_DELETE_CONFIRM_TITLE = "Delete Contact";
/** Interim: shared Leads confirmation wording. */
export const CONTACTS_DELETE_CONFIRM_MESSAGE = "Are you sure you want to delete this Contact?";
type Handlers = {
  onClone: () => void;
  onDelete: () => void;
  onFindMergeDuplicates?: () => void;
  onPrintPreview?: () => void;
  onEnrollCadence?: () => void;
};
type RowSpec = {
  id: string;
  labelKey: MessageKey;
  handler?: keyof Handlers;
  laterModule?: ModuleKey;
};
type Row = Omit<RowSpec, "labelKey"> & { label: string };
type Group<R> = { id: string; items: readonly R[] };

function labelRows(groups: readonly Group<RowSpec>[], t: CrmTranslate): Group<Row>[] {
  return groups.map((group) => ({
    id: group.id,
    items: group.items.map(({ labelKey, ...row }) => ({ ...row, label: t(labelKey) })),
  }));
}

/** Three observed groups; separators follow Delete and Mail Merge. */
const CONTACTS_RECORD_MORE_OPTIONS_SPEC: readonly Group<RowSpec>[] = [
  {
    id: "contacts-more-primary",
    items: [
      { id: "clone", labelKey: "records.chrome.cloneRecord", handler: "onClone" },
      { id: "share", labelKey: "records.chrome.shareRecord", laterModule: "M11" },
      { id: "delete", labelKey: "records.chrome.deleteRecord", handler: "onDelete" },
    ],
  },
  {
    id: "contacts-more-print",
    items: [
      { id: "print-preview", labelKey: "records.actions.printPreview", laterModule: "M6" },
      {
        id: "find-merge-duplicates",
        labelKey: "records.actions.findMergeDuplicates",
        handler: "onFindMergeDuplicates",
      },
      { id: "mail-merge", labelKey: "records.chrome.mailMerge", laterModule: "M9" },
    ],
  },
  {
    id: "contacts-more-automation",
    items: [
      { id: "run-macro", labelKey: "records.chrome.runMacro", laterModule: "M12" },
      {
        id: "customize-business-card",
        labelKey: "records.chrome.customizeBusinessCard",
        laterModule: "M11",
      },
      {
        id: "organize-contact-details",
        labelKey: "crm.moreOptions.organizeContactDetails",
        laterModule: "M11",
      },
      { id: "add-related-list", labelKey: "records.chrome.addRelatedList", laterModule: "M11" },
      { id: "review-history", labelKey: "records.chrome.reviewHistory", laterModule: "P3" },
      { id: "enroll-cadence", labelKey: "records.chrome.enrollCadence", laterModule: "P3" },
      { id: "add-kiosk", labelKey: "records.chrome.addKiosk", laterModule: "M11" },
      { id: "create-button", labelKey: "records.chrome.createButton", laterModule: "M11" },
      { id: "create-client-script", labelKey: "records.chrome.clientScript", laterModule: "M11" },
    ],
  },
];
export const CONTACTS_RECORD_MORE_OPTIONS_GROUPS: readonly Group<Row>[] = labelRows(
  CONTACTS_RECORD_MORE_OPTIONS_SPEC,
  englishCrm,
);

export function buildContactsRecordMoreMenuGroups(
  handlers: Handlers,
  t: CrmTranslate = englishCrm,
): RecordMenuGroup[] {
  const groups = labelRows(CONTACTS_RECORD_MORE_OPTIONS_SPEC, t).map((group) => ({
    id: group.id,
    items: group.items
      .filter(
        (item) =>
          item.handler !== "onFindMergeDuplicates" || handlers.onFindMergeDuplicates !== undefined,
      )
      .map(({ handler, ...row }) => {
        if (row.id === "enroll-cadence" && handlers.onEnrollCadence) {
          return { id: row.id, label: row.label, onAction: handlers.onEnrollCadence };
        }
        return {
          ...row,
          ...(handler ? { onAction: handlers[handler] } : {}),
        };
      }),
  }));
  return withPrintPreviewAction(groups, handlers.onPrintPreview);
}
