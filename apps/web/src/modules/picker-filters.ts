import { isMadeModule } from "@crm/core/records/made-modules";
import { english } from "@/i18n/catalogs";
import { buildAccountsFilterGroups } from "./accounts/list-filters";
import { buildCallsFilterGroups } from "./calls/list-filters";
import { buildCampaignsFilterGroups } from "./campaigns/list-filters";
import { buildCasesFilterGroups } from "./cases/list-filters";
import { buildContactsFilterGroups } from "./contacts/list-filters";
import { buildDealsFilterGroups } from "./deals/list-filters";
import { moduleEntry } from "./directory";
import { buildInventoryFilterGroups } from "./inventory/filters";
import { buildInvoicesFilterGroups } from "./invoices/list-filters";
import { buildLeadsFilterGroups } from "./leads/list-filters";
import { buildMeetingsFilterGroups } from "./meetings/list-filters";
import { buildProductsFilterGroups } from "./products/list-filters";
import { buildQuotesFilterGroups } from "./quotes/list-filters";
import { buildSolutionsFilterGroups } from "./solutions/list-filters";
import { buildTasksFilterGroups } from "./tasks/list-filters";
import type { ModuleScreenDefinition } from "./types";

type BuildFilterGroups = ModuleScreenDefinition["buildFilterGroups"];

const own: Readonly<Record<string, BuildFilterGroups>> = {
  Leads: buildLeadsFilterGroups,
  Contacts: buildContactsFilterGroups,
  Accounts: buildAccountsFilterGroups,
  Deals: buildDealsFilterGroups,
  Tasks: buildTasksFilterGroups,
  Events: buildMeetingsFilterGroups,
  Calls: buildCallsFilterGroups,
  Campaigns: buildCampaignsFilterGroups,
  Cases: buildCasesFilterGroups,
  Solutions: buildSolutionsFilterGroups,
  Products: buildProductsFilterGroups,
  Quotes: buildQuotesFilterGroups,
  Invoices: buildInvoicesFilterGroups,
};
/** Where the name column is not called like its field. */
const nameLabels: Readonly<Record<string, string>> = {
  Leads: "Lead Name",
  Contacts: "Contact Name",
  Events: "Title",
};

/**
 * What the window that picks records needs of a module beside its entry in the directory: the
 * filters of its list and the title of its name column. The window opens for any module, and the
 * screens of all of them (`registry.ts`) are some hundred kilobytes it does not use.
 * `registry.test.ts` keeps both the same.
 */
export function pickerFilters(
  module: string,
): { buildFilterGroups: BuildFilterGroups; linkFieldLabel: string } | undefined {
  const entry = moduleEntry(module);
  if (!entry) return undefined;
  const { linkField } = entry.list;
  const fields: Readonly<Record<string, string>> = english.metadata.fields;
  return {
    buildFilterGroups:
      own[module] ?? ((input) => buildInventoryFilterGroups(entry.apiName as never, input)),
    linkFieldLabel:
      nameLabels[module] ?? (isMadeModule(module) ? linkField : (fields[linkField] ?? linkField)),
  };
}
