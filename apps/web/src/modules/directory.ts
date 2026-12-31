import type { ModuleApiName, RecordData } from "@crm/core/records";
import {
  isMadeModule,
  MADE_NAME_FIELD,
  type MadeModuleName,
  madePluralLabel,
} from "@crm/core/records/made-modules";
import { Icons } from "@/components/ui/icon";
import type { ModuleKey } from "@/components/ui/later-module";
import { english } from "@/i18n/catalogs";
import { moduleTab } from "@/lib/crm-paths";
import { accountsRecordHeaderIdentity } from "./accounts/accounts-record-header";
import { callsRecordHeaderIdentity } from "./calls/calls-record-header";
import { campaignsRecordHeaderIdentity } from "./campaigns/campaigns-record-header";
import { casesRecordHeaderIdentity } from "./cases/cases-record-header";
import { contactsRecordHeaderIdentity } from "./contacts/contacts-record-header";
import { dealsRecordHeaderIdentity } from "./deals/deals-record-header";
import { invoicesRecordHeaderIdentity } from "./invoices/invoices-record-header";
import { leadsRecordHeaderIdentity } from "./leads/leads-record-header";
import { meetingsRecordHeaderIdentity } from "./meetings/meetings-record-header";
import { productsRecordHeaderIdentity } from "./products/products-record-header";
import { quotesRecordHeaderIdentity } from "./quotes/quotes-record-header";
import { solutionsRecordHeaderIdentity } from "./solutions/solutions-record-header";
import { tasksRecordHeaderIdentity } from "./tasks/tasks-record-header";
import type { ModuleScreenDefinition } from "./types";

/**
 * What every page needs of a module: its names, its place in the menu and what a record of it is
 * called. The screens themselves (`registry.ts`) bring the code of all lists, forms and record
 * pages, so whatever stands on every page asks here. `registry.test.ts` keeps both the same.
 */
export interface ModuleEntry
  extends Pick<
    ModuleScreenDefinition,
    "apiName" | "tab" | "singularLabel" | "pluralLabel" | "pageTitle" | "navigation" | "search"
  > {
  list: { linkField: string };
  form: Pick<ModuleScreenDefinition["form"], "recordPickerChrome">;
  detail: Pick<ModuleScreenDefinition["detail"], "linkedParties"> & {
    header: (record: RecordData) => { title: string };
  };
}

type Navigation = ModuleEntry["navigation"];
type Titled = ModuleEntry["detail"]["header"];

const entry = (
  apiName: ModuleApiName,
  names: { singular: string; plural: string },
  navigation: Navigation,
  linkField: string,
  header: Titled = ({ fields }) => ({
    title: typeof fields[linkField] === "string" ? String(fields[linkField]) : "",
  }),
  {
    search,
    linkedParties,
    ...form
  }: ModuleEntry["form"] &
    Pick<ModuleEntry, "search"> &
    Pick<ModuleEntry["detail"], "linkedParties"> = {},
): ModuleEntry => ({
  apiName,
  tab: moduleTab(apiName),
  singularLabel: names.singular,
  pluralLabel: names.plural,
  pageTitle: names.plural,
  navigation,
  ...(search ? { search } : {}),
  list: { linkField },
  form,
  detail: { header, ...(linkedParties ? { linkedParties } : {}) },
});

/** What the record pages of the sales documents introduce; the server reads it with the record. */
const parties = { linkedParties: { company: "Account_Name", contact: "Contact_Name" } };

const names = english.metadata.modules;
const entries: readonly ModuleEntry[] = [
  entry(
    "Leads",
    names.Leads,
    { id: "leads", icon: Icons.target },
    "Full_Name",
    leadsRecordHeaderIdentity,
    { search: { secondaryFields: ["Email", "Phone"] } },
  ),
  entry(
    "Contacts",
    names.Contacts,
    { id: "contacts", icon: Icons.circleUser },
    "Full_Name",
    contactsRecordHeaderIdentity,
    { search: { secondaryFields: ["Email", "Phone"] } },
  ),
  entry(
    "Accounts",
    names.Accounts,
    { id: "accounts", icon: Icons.building },
    "Account_Name",
    accountsRecordHeaderIdentity,
    { recordPickerChrome: "observed", search: { secondaryFields: ["Phone", "Website"] } },
  ),
  entry(
    "Deals",
    names.Deals,
    { id: "deals", icon: Icons.wallet },
    "Deal_Name",
    dealsRecordHeaderIdentity,
  ),
  entry(
    "Tasks",
    names.Tasks,
    { id: "tasks", icon: Icons.check, group: "activities" },
    "Subject",
    tasksRecordHeaderIdentity,
  ),
  entry(
    "Events",
    names.Meetings,
    { id: "meetings", icon: Icons.calendar, group: "activities" },
    "Event_Title",
    meetingsRecordHeaderIdentity,
  ),
  entry(
    "Calls",
    names.Calls,
    { id: "calls", icon: Icons.phone, group: "activities" },
    "Subject",
    callsRecordHeaderIdentity,
  ),
  entry(
    "Campaigns",
    names.Campaigns,
    { id: "campaigns", icon: Icons.megaphone },
    "Campaign_Name",
    campaignsRecordHeaderIdentity,
  ),
  entry(
    "Cases",
    names.Cases,
    { id: "cases", icon: Icons.ticket, group: "flat" },
    "Subject",
    casesRecordHeaderIdentity,
  ),
  entry(
    "Solutions",
    names.Solutions,
    { id: "solutions", icon: Icons.bookUser, group: "flat" },
    "Solution_Title",
    solutionsRecordHeaderIdentity,
  ),
  entry(
    "Products",
    names.Products,
    { id: "products", icon: Icons.package, group: "flat" },
    "Product_Name",
    productsRecordHeaderIdentity,
  ),
  entry(
    "Quotes",
    names.Quotes,
    { id: "quotes", icon: Icons.handshake, group: "flat" },
    "Subject",
    quotesRecordHeaderIdentity,
    parties,
  ),
  entry(
    "Sales_Orders",
    names.Sales_Orders,
    { id: "sales-orders", icon: Icons.shoppingCart, group: "flat" },
    "Subject",
    undefined,
    parties,
  ),
  entry(
    "Purchase_Orders",
    names.Purchase_Orders,
    { id: "purchase-orders", icon: Icons.clipboardList, group: "flat" },
    "Subject",
  ),
  entry(
    "Invoices",
    names.Invoices,
    { id: "invoices", icon: Icons.file, group: "flat" },
    "Subject",
    invoicesRecordHeaderIdentity,
    parties,
  ),
  entry(
    "Vendors",
    names.Vendors,
    { id: "vendors", icon: Icons.store, group: "flat" },
    "Vendor_Name",
  ),
  entry(
    "Price_Books",
    names.Price_Books,
    { id: "price-books", icon: Icons.bookOpen, group: "flat" },
    "Price_Book_Name",
  ),
  entry(
    "Services__s",
    names.Services__s,
    { id: "services", icon: Icons.userRound, group: "flat" },
    "Service_Name",
  ),
  entry(
    "Appointments__s",
    names.Appointments__s,
    { id: "appointments", icon: Icons.clock, group: "flat" },
    "Appointment_Name",
  ),
  entry(
    "Partner_Companies",
    names.Partner_Companies,
    { id: "partner-companies", icon: Icons.network, group: "prm" },
    "Partner_Company_Name",
  ),
  entry(
    "Partner_Contacts",
    names.Partner_Contacts,
    { id: "partner-contacts", icon: Icons.idCard, group: "prm" },
    "Full_Name",
  ),
  entry(
    "Deal_Registrations",
    names.Deal_Registrations,
    { id: "deal-registrations", icon: Icons.fileCheck, group: "prm" },
    "Registration_Name",
  ),
  entry(
    "Projects",
    names.Projects,
    { id: "projects", icon: Icons.projects, group: "flat" },
    "Project_Name",
  ),
];
const byName = new Map<string, ModuleEntry>(entries.map((one) => [one.apiName, one]));
const made = new Map<string, ModuleEntry>();

/** The names of a made module here are placeholders; every label looks up the shown ones. */
function madeEntry(module: MadeModuleName): ModuleEntry {
  const known = made.get(module);
  if (known) return known;
  const one = entry(
    module,
    { singular: module, plural: madePluralLabel(module) },
    { id: module, icon: Icons.grid, group: "flat" },
    MADE_NAME_FIELD,
  );
  made.set(module, one);
  return one;
}

/** Every module that has screens, in the order of the menu; without those an administrator made. */
export const getModuleEntries = (): readonly ModuleEntry[] => entries;

export const moduleEntry = (apiName: string): ModuleEntry | undefined =>
  isMadeModule(apiName) ? madeEntry(apiName) : byName.get(apiName);

export const moduleEntryByTab = (tab: string): ModuleEntry | undefined =>
  isMadeModule(tab) ? madeEntry(tab) : entries.find((one) => one.tab === tab);

export const isModuleRegistered = (
  apiName: string,
  known?: readonly Pick<ModuleEntry, "apiName">[],
): boolean =>
  known ? known.some((one) => one.apiName === apiName) : moduleEntry(apiName) !== undefined;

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
