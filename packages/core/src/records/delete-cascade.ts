import { isAttachmentParent } from "../attachments/modules";
import { isActivityParent } from "./activities";
import { isMadeModule } from "./made-modules";

/** Modules whose reference metadata lists Notes as a related list. */
export const notesParentModules = [
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Campaigns",
  "Cases",
  "Solutions",
  "Quotes",
  "Sales_Orders",
  "Purchase_Orders",
  "Invoices",
  "Vendors",
  "Price_Books",
  "Services__s",
  "Appointments__s",
  "Tasks",
  "Events",
  "Calls",
  "Products",
] as const;

/** Whether a record of the module can have notes. */
export const isNoteParent = (module: string): boolean =>
  (notesParentModules as readonly string[]).includes(module) || isMadeModule(module);

/** The reference field of each module whose links to a campaign go with the record. */
export const CAMPAIGN_MEMBER_FIELDS: Readonly<Record<string, "Campaign" | "Lead" | "Contact">> = {
  Campaigns: "Campaign",
  Leads: "Lead",
  Contacts: "Contact",
};
export const CONTACT_ROLE_FIELDS: Readonly<Record<string, "Deal" | "Contact">> = {
  Deals: "Deal",
  Contacts: "Contact",
};

export type CascadeModule =
  | "Activities"
  | "Notes"
  | "Attachments"
  | "Campaign_Members"
  | "Contact_Roles";

/**
 * The related records that are deleted, and restored, together with a record of `module`; the
 * delete confirmation names them. "Activities" stands for tasks, meetings and calls. Any other
 * related record stays and keeps its reference.
 */
export function deletedWith(module: string): CascadeModule[] {
  return [
    ...(isActivityParent(module) ? (["Activities"] as const) : []),
    ...(isNoteParent(module) ? (["Notes"] as const) : []),
    ...(isAttachmentParent(module) ? (["Attachments"] as const) : []),
    ...(CAMPAIGN_MEMBER_FIELDS[module] ? (["Campaign_Members"] as const) : []),
    ...(CONTACT_ROLE_FIELDS[module] ? (["Contact_Roles"] as const) : []),
  ];
}
