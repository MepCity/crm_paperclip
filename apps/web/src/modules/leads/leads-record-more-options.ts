import type { RecordMenuGroup } from "@/components/records/detail/record-header";
import { withPrintPreviewAction } from "@/components/records/print/print-preview-menu";
import type { ModuleKey } from "@/components/ui/later-module";
import type { MessageKey } from "@/i18n/catalogs";
import { type CrmTranslate, englishCrm } from "./crm-i18n";

/** Interim copy for single-record delete (leads-write-behaviour.md › A1, not documented in UI). */
export const LEADS_DELETE_CONFIRM_TITLE = "Delete Lead";
export const LEADS_DELETE_CONFIRM_MESSAGE = "Are you sure you want to delete this Lead?";

export type LeadsRecordMoreOptionsHandlers = {
  onClone: () => void;
  onDelete: () => void;
  onFindMergeDuplicates?: () => void;
  onPrintPreview?: () => void;
  onEnrollCadence?: () => void;
};

type SpecMenuItemKey = {
  id: string;
  labelKey: MessageKey;
  handlerKey?: keyof LeadsRecordMoreOptionsHandlers;
  laterModule?: ModuleKey;
};

type SpecMenuItem = {
  id: string;
  label: string;
  handlerKey?: keyof LeadsRecordMoreOptionsHandlers;
  laterModule?: ModuleKey;
};

export type LeadsMoreOptionsDeviation = {
  label: string;
  parityModule: string;
};

/**
 * Full More Options inventory in spec order (record-detail.md › Actions).
 * Separators match the three visual groups in the reference menu.
 */
const LEADS_RECORD_MORE_OPTIONS_SPEC: readonly {
  id: string;
  items: readonly SpecMenuItemKey[];
}[] = [
  {
    id: "leads-more-primary",
    items: [
      { id: "clone", labelKey: "records.chrome.cloneRecord", handlerKey: "onClone" },
      { id: "share", labelKey: "records.chrome.shareRecord", laterModule: "M11" },
      { id: "delete", labelKey: "records.chrome.deleteRecord", handlerKey: "onDelete" },
    ],
  },
  {
    id: "leads-more-print",
    items: [
      { id: "print-preview", labelKey: "records.actions.printPreview", laterModule: "M6" },
      {
        id: "find-merge-duplicates",
        labelKey: "records.actions.findMergeDuplicates",
        handlerKey: "onFindMergeDuplicates",
      },
      { id: "mail-merge", labelKey: "records.chrome.mailMerge", laterModule: "M10" },
    ],
  },
  {
    id: "leads-more-automation",
    items: [
      { id: "run-macro", labelKey: "records.chrome.runMacro", laterModule: "M12" },
      {
        id: "customize-business-card",
        labelKey: "records.chrome.customizeBusinessCard",
        laterModule: "M11",
      },
      {
        id: "organize-lead-details",
        labelKey: "records.chrome.organizeLeadDetails",
        laterModule: "M11",
      },
      { id: "add-related-list", labelKey: "records.chrome.addRelatedList", laterModule: "M11" },
      { id: "review-history", labelKey: "records.chrome.reviewHistory", laterModule: "M11" },
      { id: "enroll-cadence", labelKey: "records.chrome.enrollCadence", laterModule: "P3" },
      { id: "add-kiosk", labelKey: "records.chrome.addKiosk", laterModule: "P3" },
      { id: "create-button", labelKey: "records.chrome.createButton", laterModule: "M11" },
      { id: "create-client-script", labelKey: "records.chrome.clientScript", laterModule: "P3" },
    ],
  },
];

function labelSpec(t: CrmTranslate): readonly { id: string; items: readonly SpecMenuItem[] }[] {
  return LEADS_RECORD_MORE_OPTIONS_SPEC.map((group) => ({
    id: group.id,
    items: group.items.map(({ labelKey, ...item }) => ({ ...item, label: t(labelKey) })),
  }));
}

export const LEADS_RECORD_MORE_OPTIONS_SPEC_GROUPS: readonly {
  id: string;
  items: readonly SpecMenuItem[];
}[] = labelSpec(englishCrm);

/** Unimplemented menu labels with parity-checklist owning module (docs/parity-checklist.md). */
export const LEADS_RECORD_MORE_OPTIONS_DEVIATIONS: readonly LeadsMoreOptionsDeviation[] = [
  { label: englishCrm("records.chrome.shareRecord"), parityModule: "M11 (Record Share)" },
  { label: englishCrm("records.actions.printPreview"), parityModule: "M6" },
  { label: englishCrm("records.chrome.mailMerge"), parityModule: "M10" },
  { label: englishCrm("records.chrome.runMacro"), parityModule: "M12" },
  { label: englishCrm("records.chrome.customizeBusinessCard"), parityModule: "M11" },
  { label: englishCrm("records.chrome.organizeLeadDetails"), parityModule: "M11" },
  { label: englishCrm("records.chrome.addRelatedList"), parityModule: "M11" },
  { label: englishCrm("records.chrome.reviewHistory"), parityModule: "P3" },
  { label: englishCrm("records.chrome.enrollCadence"), parityModule: "P3" },
  { label: englishCrm("records.chrome.addKiosk"), parityModule: "P3" },
  { label: englishCrm("records.chrome.createButton"), parityModule: "M11" },
  { label: englishCrm("records.chrome.clientScript"), parityModule: "P3" },
];

/**
 * Keeps the observed menu inventory visible; unavailable actions retain their feature boundary.
 */
export function buildLeadsRecordMoreMenuGroups(
  handlers: LeadsRecordMoreOptionsHandlers,
  t: CrmTranslate = englishCrm,
): RecordMenuGroup[] {
  const groups: RecordMenuGroup[] = [];
  for (const group of labelSpec(t)) {
    const items = group.items
      .filter((item) => item.handlerKey !== undefined || item.laterModule !== undefined)
      .filter(
        (item) =>
          item.handlerKey !== "onFindMergeDuplicates" ||
          handlers.onFindMergeDuplicates !== undefined,
      )
      .map((item) => {
        const key = item.handlerKey;
        if (item.id === "enroll-cadence" && handlers.onEnrollCadence) {
          return {
            id: item.id,
            label: item.label,
            onAction: handlers.onEnrollCadence,
          };
        }
        return {
          id: item.id,
          label: item.label,
          ...(key ? { onAction: handlers[key] } : {}),
          ...(item.laterModule ? { laterModule: item.laterModule } : {}),
        };
      });
    if (items.length > 0) {
      groups.push({ id: group.id, items });
    }
  }
  return withPrintPreviewAction(groups, handlers.onPrintPreview);
}
