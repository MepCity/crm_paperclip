import { isMadeModule } from "../records/made-modules";

/**
 * The one definition of which modules can own attachments. Server (API
 * acceptance) and client (card mounting, timeline events) both derive from it;
 * it is free of server code so the client bundle can import it.
 */
export const ATTACHMENT_CARD_MODULES = [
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
  "Partner_Companies",
  "Partner_Contacts",
  "Deal_Registrations",
  "Projects",
  "Products",
  "Tasks",
  "Events",
  "Calls",
] as const;

/** API parents also include Notes (composer), which has no card of its own. */
export const ATTACHMENT_PARENT_MODULES: readonly string[] = [...ATTACHMENT_CARD_MODULES, "Notes"];

/** Whether a record of the module, or a note, can own attachments. */
export const isAttachmentParent = (module: string): boolean =>
  ATTACHMENT_PARENT_MODULES.includes(module) || isMadeModule(module);

export type AttachmentCardModule = (typeof ATTACHMENT_CARD_MODULES)[number];

export function supportsAttachmentCard(module: string): boolean {
  return (ATTACHMENT_CARD_MODULES as readonly string[]).includes(module) || isMadeModule(module);
}
