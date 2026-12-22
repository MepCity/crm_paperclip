import type { RecordMenuGroup } from "@/components/records/detail/record-header";
import { withPrintPreviewAction } from "@/components/records/print/print-preview-menu";
import type { ModuleKey } from "@/components/ui/later-module";
import type { MessageKey } from "@/i18n/catalogs";
import { type CrmTranslate, englishCrm } from "../leads/crm-i18n";

export const ACCOUNTS_DELETE_CONFIRM_TITLE = "Delete Account";
export const ACCOUNTS_DELETE_CONFIRM_MESSAGE = "Are you sure you want to delete this Account?";

type Handlers = {
  onClone: () => void;
  onDelete: () => void;
  onFindMergeDuplicates?: () => void;
  onPrintPreview?: () => void;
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

/** Thirteen rows; Run Macro and Enroll to Cadence are absent on Accounts (AD-07.x). */
const ACCOUNTS_RECORD_MORE_OPTIONS_SPEC: readonly Group<RowSpec>[] = [
  {
    id: "accounts-more-primary",
    items: [
      { id: "clone", labelKey: "records.chrome.cloneRecord", handler: "onClone" },
      { id: "share", labelKey: "records.chrome.shareRecord", laterModule: "M11" },
      { id: "delete", labelKey: "records.chrome.deleteRecord", handler: "onDelete" },
    ],
  },
  {
    id: "accounts-more-print",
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
    id: "accounts-more-automation",
    items: [
      {
        id: "customize-business-card",
        labelKey: "records.chrome.customizeBusinessCard",
        laterModule: "M11",
      },
      {
        id: "organize-account-details",
        labelKey: "crm.moreOptions.organizeAccountDetails",
        laterModule: "M11",
      },
      { id: "add-related-list", labelKey: "records.chrome.addRelatedList", laterModule: "M11" },
      { id: "review-history", labelKey: "records.chrome.reviewHistory", laterModule: "P3" },
      { id: "add-kiosk", labelKey: "records.chrome.addKiosk", laterModule: "M11" },
      { id: "create-button", labelKey: "records.chrome.createButton", laterModule: "M11" },
      { id: "create-client-script", labelKey: "records.chrome.clientScript", laterModule: "M11" },
    ],
  },
];

export const ACCOUNTS_RECORD_MORE_OPTIONS_GROUPS: readonly Group<Row>[] = labelRows(
  ACCOUNTS_RECORD_MORE_OPTIONS_SPEC,
  englishCrm,
);

/** `recordNoun` names the module in the "Organize ... Details" row of modules sharing this menu. */
export function buildAccountsRecordMoreMenuGroups(
  handlers: Handlers,
  recordNoun = "Account",
  t: CrmTranslate = englishCrm,
): RecordMenuGroup[] {
  const groups = labelRows(ACCOUNTS_RECORD_MORE_OPTIONS_SPEC, t).map((group) => ({
    id: group.id,
    items: group.items
      .filter(
        (item) =>
          item.handler !== "onFindMergeDuplicates" || handlers.onFindMergeDuplicates !== undefined,
      )
      .map(({ handler, ...row }) => ({
        ...row,
        // Modules sharing this menu pass their own noun; their owners translate that row.
        ...(row.id === "organize-account-details" && recordNoun !== "Account"
          ? {
              id: `organize-${recordNoun.toLowerCase()}-details`,
              label: `Organize ${recordNoun} Details`,
            }
          : {}),
        ...(handler ? { onAction: handlers[handler] } : {}),
      })),
  }));
  return withPrintPreviewAction(groups, handlers.onPrintPreview);
}
