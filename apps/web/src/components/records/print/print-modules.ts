import type { ModuleApiName } from "@crm/core/records";
import { isMadeModule } from "@crm/core/records/made-modules";

/**
 * Module 6 print page (interim rule, own layout: the reference print page could not be
 * captured). Record Print Preview exists for these modules.
 */
export const PRINT_PREVIEW_MODULES: readonly ModuleApiName[] = [
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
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

/** List "Print Default view": the reference Deals list shows no Print View entry. */
export const PRINT_LIST_MODULES: readonly ModuleApiName[] = [
  "Leads",
  "Contacts",
  "Accounts",
  "Cases",
  "Sales_Orders",
  "Purchase_Orders",
  "Vendors",
  "Price_Books",
  "Services__s",
  "Appointments__s",
  "Partner_Companies",
  "Partner_Contacts",
  "Deal_Registrations",
  "Projects",
];

export function supportsRecordPrint(module: ModuleApiName): boolean {
  return PRINT_PREVIEW_MODULES.includes(module) || isMadeModule(module);
}

export function supportsListPrint(module: ModuleApiName): boolean {
  return PRINT_LIST_MODULES.includes(module) || isMadeModule(module);
}
