import type { ModuleApiName } from "@crm/core/records";
import { isMadeModule } from "@crm/core/records/made-modules";
import type { MenuAction } from "@/components/ui/menu";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";

type Translate = (key: MessageKey, values?: MessageValues) => string;

/** Every row the "..." menu of a list can have; `|` draws a line above the row that follows. */
export type ListMenuId =
  | "mass-transfer"
  | "mass-delete"
  | "mass-update"
  | "mass-convert"
  | "tags"
  | "assignment-rules"
  | "reorder-purchase"
  | "drafts"
  | "mass-email"
  | "approve"
  | "deduplicate"
  | "campaigns"
  | "client-script"
  | "export"
  | "sheet"
  | "print";

/** Rows of the create button's arrow. */
export type CreateMenuId =
  | "create-from-image"
  | "import"
  | "import-line-items"
  | "import-notes"
  | "facebook-sync"
  | "linkedin-sync"
  | "tiktok-sync";

const mass = ["mass-transfer", "mass-delete", "mass-update"] as const;
const end = ["client-script", "export", "|", "sheet", "print"] as const;
const activity = [...mass, "tags", "client-script", "export", "|", "print"] as const;
const document = ["tags", "drafts", "client-script", "export", "print"] as const;
const booking = ["mass-delete", "tags", "export", "|", "print"] as const;
const plain = [...mass, "tags", "drafts", ...end] as const;
const made = [
  ...mass,
  "tags",
  "assignment-rules",
  "drafts",
  "mass-email",
  "approve",
  "deduplicate",
  ...end,
] as const;

/**
 * The "..." menu of each module, in the reference's order. This is the only place that says which
 * module offers what, so a difference between two modules is always a decision.
 */
export const LIST_MENUS: Readonly<Record<string, readonly (ListMenuId | "|")[]>> = {
  Leads: [
    ...mass,
    "mass-convert",
    "tags",
    "assignment-rules",
    "drafts",
    "mass-email",
    "approve",
    "deduplicate",
    "campaigns",
    ...end,
  ],
  Contacts: [
    ...mass,
    "tags",
    "assignment-rules",
    "drafts",
    "mass-email",
    "approve",
    "deduplicate",
    "campaigns",
    ...end,
  ],
  Accounts: [...mass, "tags", "assignment-rules", "drafts", "deduplicate", ...end],
  Deals: [...mass, "tags", "assignment-rules", "drafts", "mass-email", "deduplicate", ...end],
  Campaigns: plain,
  Tasks: [...mass, "tags", "assignment-rules", "client-script", "export", "|", "print"],
  Events: activity,
  Calls: activity,
  Products: [...mass, "tags", "reorder-purchase", ...end],
  Quotes: document,
  Sales_Orders: document,
  Purchase_Orders: document,
  Invoices: document,
  Vendors: [
    ...mass,
    "tags",
    "reorder-purchase",
    "drafts",
    "mass-email",
    "approve",
    "deduplicate",
    ...end,
  ],
  Price_Books: plain,
  Cases: [...mass, "tags", "drafts", "mass-email", "approve", ...end],
  Solutions: plain,
  Services__s: booking,
  Appointments__s: booking,
};

const withImage = ["create-from-image", "import", "import-notes"] as const;
const withoutImage = ["import", "import-notes"] as const;
const withLines = ["create-from-image", "import", "import-line-items", "import-notes"] as const;

/** The create arrow of each module; an empty list draws the button without an arrow. */
export const CREATE_MENUS: Readonly<Record<string, readonly CreateMenuId[]>> = {
  Leads: [...withImage, "facebook-sync", "linkedin-sync", "tiktok-sync"],
  Contacts: withImage,
  Accounts: withImage,
  Deals: withImage,
  Campaigns: withoutImage,
  Tasks: withoutImage,
  Events: withoutImage,
  Calls: withoutImage,
  Products: withImage,
  Quotes: withLines,
  Sales_Orders: withLines,
  Purchase_Orders: withLines,
  Invoices: withLines,
  Vendors: withImage,
  Price_Books: withImage,
  Cases: withImage,
  Solutions: withImage,
  Services__s: [],
  Appointments__s: [],
};

export const listMenuOf = (module: ModuleApiName) =>
  LIST_MENUS[module] ?? (isMadeModule(module) ? made : plain);
export const createMenuOf = (module: ModuleApiName) => CREATE_MENUS[module] ?? withImage;

const LABELS = {
  "mass-transfer": "records.chrome.massTransfer",
  "mass-delete": "records.actions.massDelete",
  "mass-update": "records.actions.massUpdate",
  "mass-convert": "records.chrome.massConvert",
  tags: "records.actions.manageTags",
  "assignment-rules": "records.chrome.assignmentRules",
  "reorder-purchase": "records.chrome.reorderPurchase",
  drafts: "records.chrome.drafts",
  "mass-email": "records.chrome.massEmail",
  approve: "records.chrome.approveModule",
  deduplicate: "records.chrome.deduplicateModule",
  campaigns: "records.chrome.addCampaigns",
  "client-script": "records.chrome.clientScript",
  export: "records.chrome.exportModule",
  sheet: "records.chrome.sheetView",
  print: "records.chrome.printView",
} as const satisfies Record<ListMenuId, MessageKey>;

const withDrafts = (rows: readonly (ListMenuId | "|")[]) => {
  const at =
    rows.indexOf("client-script") < 0 ? rows.indexOf("export") : rows.indexOf("client-script");
  return [...rows.slice(0, at), "drafts" as const, ...rows.slice(at)];
};

/** The rows of a module's menu with their names; what a row does belongs to the list. */
export function listMenu(
  module: ModuleApiName,
  plural: string,
  t: Translate,
  /** Drafts are the only way back to a half-filled wizard, so they stay in reach while there are any. */
  hasDrafts = false,
): (Omit<MenuAction, "id" | "onAction" | "submenu"> & { id: ListMenuId })[] {
  const own = listMenuOf(module);
  const rows = hasDrafts && !own.includes("drafts") ? withDrafts(own) : own;
  return rows.flatMap((id, index) =>
    id === "|"
      ? []
      : {
          id,
          label: t(LABELS[id], { module: plural }),
          ...(rows[index - 1] === "|" ? { separatorBefore: true } : {}),
          ...(id === "client-script" || (id === "print" && rows.includes("|"))
            ? { accent: true }
            : {}),
        },
  );
}
