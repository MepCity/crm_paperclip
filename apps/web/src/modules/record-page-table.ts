import { canMergeRecords } from "@crm/core/records/merge-modules";
import type { RecordMenuGroup } from "@/components/records/detail/record-header";
import type { ModuleKey } from "@/components/ui/later-module";
import { english, type MessageKey } from "@/i18n/catalogs";
import { type CrmTranslate, englishCrm } from "./leads/crm-i18n";
import type { ModuleScreenDefinition, RelatedListDefinition } from "./types";

export { LIST_LINKS } from "./related-list-catalogue";

/**
 * What the record page of each module offers, as measured on the reference CRM: the rows of the
 * "..." menu between its separators, the buttons of the header and the related lists in order.
 * Every page is built from this one table, so a difference between modules is one somebody chose;
 * `record-page-table.test.tsx` holds every registered module to its row.
 */
export interface RecordPage {
  menu: readonly (readonly MenuRow[])[];
  /** Every button the header can show; some depend on the record. */
  buttons: readonly string[];
  /** Lists that show only where they are used, and those an organization adds, follow these. */
  lists: readonly string[];
  /** Lists we can draw that the reference does not have on this page, so nobody sees them. */
  hiddenLists?: readonly string[];
}

type Handlers = Parameters<ModuleScreenDefinition["detail"]["moreOptions"]>[0];

/** Without a handler a row waits for the record screen, which gives it its action. */
const ROWS = {
  edit: { labelKey: "common.actions.edit", handler: "onEdit" },
  clone: { labelKey: "records.chrome.cloneRecord", handler: "onClone" },
  share: { labelKey: "records.chrome.shareRecord", later: "M11" },
  delete: { labelKey: "records.chrome.deleteRecord", handler: "onDelete" },
  "print-preview": { labelKey: "records.actions.printPreview", handler: "onPrintPreview" },
  "export-pdf": { labelKey: "records.actions.exportToPdf", handler: "onExportPdf" },
  "send-email": { labelKey: "records.actions.sendEmail" },
  "export-meeting": { labelKey: "work.labels.exportMeeting" },
  "find-merge-duplicates": {
    labelKey: "records.actions.findMergeDuplicates",
    handler: "onFindMergeDuplicates",
  },
  "mail-merge": { labelKey: "records.chrome.mailMerge", later: "M9" },
  "run-macro": { labelKey: "records.chrome.runMacro", later: "M12" },
  "customize-business-card": { labelKey: "records.chrome.customizeBusinessCard", later: "M11" },
  /** Carries the name of the module in its id and its label. */
  organize: { labelKey: "records.chrome.organizeDetails", later: "M11" },
  "add-related-list": { labelKey: "records.chrome.addRelatedList", later: "M11" },
  "review-history": { labelKey: "records.chrome.reviewHistory", later: "P3" },
  "enroll-cadence": {
    labelKey: "records.chrome.enrollCadence",
    handler: "onEnrollCadence",
    later: "P3",
  },
  "add-kiosk": { labelKey: "records.chrome.addKiosk", later: "M11" },
  "create-button": { labelKey: "records.chrome.createButton", later: "M11" },
  "create-client-script": { labelKey: "records.chrome.clientScript", later: "M11" },
} as const satisfies Record<
  string,
  { labelKey: MessageKey; handler?: keyof Handlers; later?: ModuleKey }
>;
export type MenuRow = keyof typeof ROWS;

const RECORD: readonly MenuRow[] = ["clone", "share", "delete"];
const PAGE_SETUP: readonly MenuRow[] = [
  "customize-business-card",
  "organize",
  "add-related-list",
  "review-history",
  "add-kiosk",
  "create-button",
  "create-client-script",
];
/** Activities have neither a review process nor kiosks. */
const ACTIVITY_SETUP: readonly MenuRow[] = [
  "customize-business-card",
  "organize",
  "add-related-list",
  "create-button",
  "create-client-script",
];
const SALES_SETUP: readonly MenuRow[] = [
  "run-macro",
  "customize-business-card",
  "organize",
  "add-related-list",
  "review-history",
  "enroll-cadence",
  "add-kiosk",
  "create-button",
  "create-client-script",
];
const FULL: readonly MenuRow[] = ["print-preview", "mail-merge"];
const SALES_MENU = [RECORD, FULL, SALES_SETUP];
/** Mail merge does not know these modules. */
const PLAIN_MENU = [RECORD, ["print-preview"], PAGE_SETUP] as const;
const DOCUMENT_MENU = [
  RECORD,
  ["print-preview", "export-pdf", "send-email", "mail-merge"],
  PAGE_SETUP,
] as const;

const ACTIVITIES = ["open-activities", "closed-activities"] as const;
const DOCUMENT_LISTS = [...ACTIVITIES, "emails"] as const;
const ACTIVITY_LISTS = ["notes", "attachments"] as const;

export const RECORD_PAGES: Readonly<Record<string, RecordPage>> = {
  Leads: {
    menu: SALES_MENU,
    buttons: ["send-email", "convert", "edit"],
    lists: [
      "notes",
      "connected-records",
      "cadences",
      "attachments",
      "products",
      ...ACTIVITIES,
      "invited-meetings",
      "emails",
      "campaigns",
      "social",
      "voice-of-the-customer",
    ],
  },
  Contacts: {
    menu: SALES_MENU,
    buttons: ["send-email", "edit"],
    lists: [
      "notes",
      "connected-records",
      "attachments",
      "cadences",
      "deals",
      ...ACTIVITIES,
      "invited-meetings",
      "products",
      "cases",
      "quotes",
      "sales-orders",
      "purchase-orders",
      "emails",
      "invoices",
      "campaigns",
      "social",
      "reporting-contacts",
      "voice-of-the-customer",
    ],
  },
  Accounts: {
    menu: [RECORD, FULL, PAGE_SETUP],
    buttons: ["send-email", "edit"],
    lists: [
      "notes",
      "connected-records",
      "attachments",
      "deals",
      "contacts",
      "emails",
      ...ACTIVITIES,
      "products",
      "quotes",
      "sales-orders",
      "invoices",
      "member-accounts",
      "cases",
      "social",
      // Only while the organization has the projects app.
      "projects",
    ],
    hiddenLists: ["cadences"],
  },
  Deals: {
    menu: SALES_MENU,
    buttons: ["send-email", "edit", "create-project"],
    lists: [
      // Only with team selling.
      "deal-team",
      "notes",
      "connected-records",
      "attachments",
      "stage-history",
      "competitors",
      "cadences",
      ...ACTIVITIES,
      "products",
      "quotes",
      "sales-orders",
      "contact-roles",
      "emails",
      "cases",
      "invoices",
      // Only while the organization has the projects app.
      "projects",
    ],
  },
  Tasks: {
    menu: [RECORD, ["print-preview"], ACTIVITY_SETUP],
    buttons: ["close-task", "edit"],
    lists: ACTIVITY_LISTS,
  },
  Events: {
    menu: [RECORD, ["print-preview", "export-meeting"], ACTIVITY_SETUP],
    buttons: ["edit"],
    lists: ACTIVITY_LISTS,
  },
  Calls: {
    menu: [["edit", "share", "delete"], ["print-preview", "send-email"], ACTIVITY_SETUP],
    buttons: ["reschedule-call", "mark-as-completed"],
    lists: ACTIVITY_LISTS,
  },
  Campaigns: {
    menu: PLAIN_MENU,
    buttons: ["edit"],
    lists: [
      "notes",
      "connected-records",
      "child-campaigns",
      "open-activities",
      "attachments",
      "closed-activities",
      "leads",
      "deals",
      "contacts",
    ],
  },
  Cases: {
    menu: PLAIN_MENU,
    buttons: ["edit"],
    lists: ["notes", "connected-records", "attachments", ...DOCUMENT_LISTS],
  },
  Solutions: {
    menu: PLAIN_MENU,
    buttons: ["edit"],
    lists: ["notes", "connected-records", "attachments"],
  },
  Products: {
    menu: PLAIN_MENU,
    buttons: ["edit"],
    lists: [
      "notes",
      "connected-records",
      "attachments",
      "price_books",
      ...ACTIVITIES,
      "cases",
      "solutions",
      "contacts",
      "leads",
      "deals",
      "accounts",
    ],
    hiddenLists: ["quotes", "sales-orders", "invoices"],
  },
  Quotes: {
    menu: DOCUMENT_MENU,
    buttons: ["convert", "edit"],
    lists: ["notes", "connected-records", "sales-orders", "attachments", ...DOCUMENT_LISTS],
  },
  Sales_Orders: {
    menu: DOCUMENT_MENU,
    buttons: ["convert", "edit"],
    lists: ["notes", "connected-records", "attachments", "invoices", ...DOCUMENT_LISTS],
  },
  Purchase_Orders: {
    menu: DOCUMENT_MENU,
    buttons: ["edit"],
    lists: ["notes", "connected-records", "attachments", ...DOCUMENT_LISTS],
  },
  Invoices: {
    menu: DOCUMENT_MENU,
    buttons: ["edit"],
    lists: ["notes", "connected-records", "attachments", ...DOCUMENT_LISTS],
  },
  Vendors: {
    menu: PLAIN_MENU,
    buttons: ["edit"],
    lists: [
      "notes",
      "connected-records",
      "attachments",
      "products",
      "purchase-orders",
      "contacts",
      "open-activities",
      "emails",
      "closed-activities",
    ],
  },
  Price_Books: {
    menu: PLAIN_MENU,
    buttons: ["edit"],
    lists: ["notes", "products", "attachments"],
  },
  Services__s: {
    menu: PLAIN_MENU,
    buttons: ["edit", "service-state"],
    lists: ["notes", "appointments", "attachments"],
  },
  Appointments__s: {
    menu: PLAIN_MENU,
    buttons: ["appointment-complete", "appointment-reschedule", "appointment-cancel", "edit"],
    lists: ["notes", "attachments"],
  },
  Partner_Companies: {
    menu: PLAIN_MENU,
    buttons: ["edit"],
    lists: [
      "notes",
      "attachments",
      "partner-contacts",
      "deal-registrations",
      "deals",
      "accounts",
      "leads",
      ...ACTIVITIES,
    ],
  },
  Partner_Contacts: {
    menu: PLAIN_MENU,
    buttons: ["edit"],
    lists: ["notes", "attachments", "deal-registrations", "deals", "accounts", "leads"],
  },
  Deal_Registrations: {
    menu: PLAIN_MENU,
    buttons: ["edit"],
    lists: ["notes", "attachments"],
  },
  Projects: {
    menu: PLAIN_MENU,
    buttons: ["edit", "save-as-template"],
    lists: ["project-plan", "time-records", "notes", "attachments", ...ACTIVITIES],
  },
};

/** The page of a module an administrator made. */
export const MADE_RECORD_PAGE: RecordPage = {
  menu: [RECORD, FULL, PAGE_SETUP],
  buttons: ["edit"],
  lists: ["notes", "attachments", ...ACTIVITIES],
};

export const recordPageOf = (module: string): RecordPage => {
  const page = RECORD_PAGES[module] ?? MADE_RECORD_PAGE;
  if (!canMergeRecords(module)) return page;
  // Which modules merge duplicates is decided in one place for the service as well.
  const withMerge = (id: MenuRow): MenuRow[] =>
    id === "print-preview" ? [id, "find-merge-duplicates"] : [id];
  return { ...page, menu: page.menu.map((rows) => rows.flatMap(withMerge)) };
};

const GROUPS = ["primary", "print", "setup"] as const;

/** The "..." menu of a module's record page; a job the module cannot do has no row. */
export function recordMoreMenu(
  module: string,
  handlers: Handlers,
  t: CrmTranslate = englishCrm,
): RecordMenuGroup[] {
  const known = Object.hasOwn(english.metadata.modules, module);
  const noun = known
    ? english.metadata.modules[module as keyof typeof english.metadata.modules].singular
    : module;
  const name = known ? t(`metadata.modules.${module}.singular` as MessageKey) : module;
  return recordPageOf(module).menu.map((rows, index) => ({
    id: GROUPS[index] ?? String(index),
    items: rows.flatMap((id): RecordMenuGroup["items"][number][] => {
      const row: { labelKey: MessageKey; handler?: keyof Handlers; later?: ModuleKey } = ROWS[id];
      const run = row.handler && handlers[row.handler];
      if (id === "find-merge-duplicates" && !run) return [];
      return [
        {
          id: id === "organize" ? `organize-${noun.toLowerCase()}-details` : id,
          label: t(row.labelKey, id === "organize" ? { module: name } : undefined),
          ...(run ? { onAction: run } : row.later ? { laterModule: row.later } : {}),
        },
      ];
    }),
  }));
}

/** The lists of a page in the order of its module, without those the reference does not have. */
export function arrangeLists(
  module: string,
  lists: readonly RelatedListDefinition[],
): readonly RelatedListDefinition[] {
  const page = recordPageOf(module);
  const place = (list: RelatedListDefinition) => {
    const index = page.lists.indexOf(list.id);
    return index < 0 ? page.lists.length : index;
  };
  return lists
    .filter((list) => !page.hiddenLists?.includes(list.id))
    .map((list, index) => ({ list, index }))
    .sort((a, b) => place(a.list) - place(b.list) || a.index - b.index)
    .map(({ list }) => list);
}
