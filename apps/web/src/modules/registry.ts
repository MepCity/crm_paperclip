import { isMadeModule } from "@crm/core/records/made-modules";
import type { ModuleKey } from "@/components/ui/later-module";
import { accountsScreenDefinition } from "./accounts/definition";
import { appointmentsScreenDefinition } from "./appointments/definition";
import { callsScreenDefinition } from "./calls/definition";
import { campaignsScreenDefinition } from "./campaigns/definition";
import { casesScreenDefinition } from "./cases/definition";
import { contactsScreenDefinition } from "./contacts/definition";
import { dealsScreenDefinition } from "./deals/definition";
import { invoicesScreenDefinition } from "./invoices/definition";
import { leadsScreenDefinition } from "./leads/definition";
import { madeScreenDefinition } from "./made/definition";
import { meetingsScreenDefinition } from "./meetings/definition";
import {
  dealRegistrationsScreenDefinition,
  partnerCompaniesScreenDefinition,
  partnerContactsScreenDefinition,
} from "./partners/definition";
import { priceBooksScreenDefinition } from "./price-books/definition";
import { productsScreenDefinition } from "./products/definition";
import { projectsScreenDefinition } from "./projects/definition";
import { purchaseOrdersScreenDefinition } from "./purchase-orders/definition";
import { quotesScreenDefinition } from "./quotes/definition";
import { salesOrdersScreenDefinition } from "./sales-orders/definition";
import { servicesScreenDefinition } from "./services/definition";
import { solutionsScreenDefinition } from "./solutions/definition";
import { tasksScreenDefinition } from "./tasks/definition";
import type { ModuleScreenDefinition } from "./types";
import { vendorsScreenDefinition } from "./vendors/definition";

/** Module to laterModule key mapping maintained in one single place. */
export const MODULE_LATER_KEYS: Readonly<Record<string, ModuleKey>> = {
  Accounts: "M3",
  Deals: "M4",
  Activities: "M5",
  Tasks: "M5",
  Meetings: "M5",
  Events: "M5",
  Calls: "M5",
  Campaigns: "M7",
  Cases: "M8",
  Solutions: "M8",
  Documents: "M9",
  Vendors: "P2",
  Products: "P2",
  Price_Books: "P2",
  Services__s: "P2",
  Appointments__s: "P2",
  Partner_Companies: "P2",
  Partner_Contacts: "P2",
  Deal_Registrations: "P2",
  Projects: "P2",
  Quotes: "P2",
  Sales_Orders: "P2",
  Purchase_Orders: "P2",
  Invoices: "P2",
};

export function resolveModuleLaterKey(moduleApiName: string): ModuleKey {
  return MODULE_LATER_KEYS[moduleApiName] ?? "P3";
}

let cachedModuleScreens: readonly ModuleScreenDefinition[] | undefined;

/** Add a shipped module here to enable its routes and shell entries together. */
export function getModuleScreens(): readonly ModuleScreenDefinition[] {
  if (!cachedModuleScreens) {
    cachedModuleScreens = [
      leadsScreenDefinition,
      contactsScreenDefinition,
      accountsScreenDefinition,
      dealsScreenDefinition,
      tasksScreenDefinition,
      meetingsScreenDefinition,
      callsScreenDefinition,
      campaignsScreenDefinition,
      casesScreenDefinition,
      solutionsScreenDefinition,
      productsScreenDefinition,
      quotesScreenDefinition,
      salesOrdersScreenDefinition(),
      purchaseOrdersScreenDefinition(),
      invoicesScreenDefinition,
      vendorsScreenDefinition(),
      priceBooksScreenDefinition(),
      servicesScreenDefinition(),
      appointmentsScreenDefinition(),
      partnerCompaniesScreenDefinition(),
      partnerContactsScreenDefinition(),
      dealRegistrationsScreenDefinition(),
      projectsScreenDefinition(),
    ];
  }
  return cachedModuleScreens;
}

/** Backward-compatible export delegating to getModuleScreens(). */
export const moduleScreens: readonly ModuleScreenDefinition[] = new Proxy(
  [] as unknown as readonly ModuleScreenDefinition[],
  {
    get(_target, prop, receiver) {
      const screens = getModuleScreens();
      const val = Reflect.get(screens, prop, receiver);
      return typeof val === "function" ? val.bind(screens) : val;
    },
  },
);

/**
 * The screens a module's name stands for. A made module always has some: whether the organization
 * has the module is a question for the server, which answers it before a page is drawn.
 */
export function resolveModuleScreen(
  tab: string,
  definitions?: readonly ModuleScreenDefinition[],
): ModuleScreenDefinition | undefined {
  if (!definitions && isMadeModule(tab)) return madeScreenDefinition(tab);
  return (definitions ?? getModuleScreens()).find((definition) => definition.tab === tab);
}

export function resolveModuleScreenByApiName(
  apiName: string,
  definitions?: readonly ModuleScreenDefinition[],
): ModuleScreenDefinition | undefined {
  if (!definitions && isMadeModule(apiName)) return madeScreenDefinition(apiName);
  return (definitions ?? getModuleScreens()).find((definition) => definition?.apiName === apiName);
}

export function isModuleRegistered(
  moduleApiName: string,
  definitions?: readonly ModuleScreenDefinition[],
): boolean {
  if (!definitions && isMadeModule(moduleApiName)) return true;
  return (definitions ?? getModuleScreens()).some(
    (definition) => definition?.apiName === moduleApiName,
  );
}
