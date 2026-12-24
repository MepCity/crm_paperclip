import type { ModuleApiName } from "@crm/core/records";
import { isMadeModule } from "@crm/core/records/made-modules";

/**
 * Modules whose records and lists have a print page (interim rule, own layout: the reference
 * print page could not be captured). The page draws the sections and columns of any module.
 */
export const PRINT_MODULES: readonly ModuleApiName[] = [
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
];

export function supportsPrint(module: ModuleApiName): boolean {
  return PRINT_MODULES.includes(module) || isMadeModule(module);
}
