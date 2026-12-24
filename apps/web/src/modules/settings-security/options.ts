import type { SecurityUser } from "./types";

/** Modules of the "Entity" filter; the list itself also names records of any other module. */
export const AUDITED_MODULES = [
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Tasks",
  "Events",
  "Calls",
  "Campaigns",
  "Cases",
  "Solutions",
  "Products",
  "Vendors",
  "Price_Books",
  "Services__s",
  "Appointments__s",
  "Partner_Companies",
  "Partner_Contacts",
  "Deal_Registrations",
  "Projects",
  "Quotes",
  "Sales_Orders",
  "Purchase_Orders",
  "Invoices",
] as const;

export function userOptions(names: ReadonlyMap<string, string>): SecurityUser[] {
  return [...names]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, "tr"));
}
