import {
  type FieldDataType,
  type ModuleApiName,
  SEARCH_RELEVANCE_SORT_FIELD,
  type SortSpec,
} from "@crm/core/records";
import type { ModuleKey } from "@/components/ui/later-module";
import { english, type MessageKey, translator } from "@/i18n/catalogs";
import {
  getModuleEntries,
  isModuleRegistered,
  type ModuleEntry,
  resolveModuleLaterKey,
} from "@/modules/directory";

export interface DocumentedModuleFilterItem {
  id: string;
  moduleApiName: ModuleApiName;
  label: string;
  isRegistered: boolean;
  laterModule?: ModuleKey;
}

export interface DocumentedModuleFilterSpec {
  id: string;
  moduleApiName: ModuleApiName;
  label: string;
}

export const DOCUMENTED_MODULE_FILTER_SPECS: readonly DocumentedModuleFilterSpec[] = [
  { id: "S-31.4", moduleApiName: "Leads", label: english.metadata.modules.Leads.plural },
  { id: "S-31.1", moduleApiName: "Contacts", label: english.metadata.modules.Contacts.plural },
  { id: "S-31.2", moduleApiName: "Accounts", label: english.metadata.modules.Accounts.plural },
  { id: "S-31.5", moduleApiName: "Deals", label: english.metadata.modules.Deals.plural },
  { id: "S-31.3", moduleApiName: "Tasks", label: english.metadata.modules.Tasks.plural },
  { id: "S-31.6", moduleApiName: "Events", label: english.metadata.modules.Meetings.plural },
  { id: "S-31.7", moduleApiName: "Calls", label: english.metadata.modules.Calls.plural },
  { id: "S-31.8", moduleApiName: "Products", label: english.metadata.modules.Products.plural },
];

/** The other modules in the order of the reference; modules it does not have come after them. */
const FURTHER_MODULES: readonly string[] = [
  "Quotes",
  "Sales_Orders",
  "Purchase_Orders",
  "Invoices",
  "Campaigns",
  "Vendors",
  "Price_Books",
  "Cases",
  "Solutions",
  "Services",
  "Appointments__s",
];
const placeOf = (name: string) =>
  FURTHER_MODULES.includes(name) ? FURTHER_MODULES.indexOf(name) : FURTHER_MODULES.length;

export function getDocumentedModuleFilterItems(
  definitions: readonly Pick<ModuleEntry, "apiName" | "pluralLabel">[] = getModuleEntries(),
): readonly DocumentedModuleFilterItem[] {
  const documented = DOCUMENTED_MODULE_FILTER_SPECS.map((item) => {
    const isRegistered = isModuleRegistered(item.moduleApiName, definitions);
    return {
      ...item,
      isRegistered,
      laterModule: isRegistered ? undefined : resolveModuleLaterKey(item.label),
    };
  });

  const documentedApiNames = new Set<string>(
    DOCUMENTED_MODULE_FILTER_SPECS.map((s) => s.moduleApiName),
  );
  const extraItems: DocumentedModuleFilterItem[] = [];
  for (const def of definitions) {
    if (!documentedApiNames.has(def.apiName)) {
      extraItems.push({
        id: `custom-${def.apiName}`,
        moduleApiName: def.apiName,
        label: def.pluralLabel ?? def.apiName,
        isRegistered: true,
      });
    }
  }

  extraItems.sort((one, other) => placeOf(one.moduleApiName) - placeOf(other.moduleApiName));
  const notesItem: DocumentedModuleFilterItem = {
    id: "S-31.Notes",
    moduleApiName: "Notes",
    label: english.metadata.modules.Notes.plural,
    isRegistered: true,
  };
  return [...documented, ...extraItems, notesItem];
}

export const DOCUMENTED_MODULE_FILTER_ITEMS: readonly DocumentedModuleFilterItem[] =
  getDocumentedModuleFilterItems();

const en = translator("en");
const keyed = (labelKey: MessageKey) => ({ labelKey, label: en(labelKey) });

export interface SystemFilterField {
  id: string;
  apiName: string;
  /** English label; display `labelKey` through the UI translator. */
  label: string;
  labelKey: MessageKey;
  dataType: FieldDataType;
}

export const SYSTEM_FILTER_FIELDS: readonly SystemFilterField[] = [
  {
    id: "S-32.3",
    apiName: "Modified_Time",
    ...keyed("recordUi.search.modifiedDate"),
    dataType: "datetime",
  },
  {
    id: "S-32.4",
    apiName: "Modified_By",
    ...keyed("recordUi.search.modifiedBy"),
    dataType: "ownerlookup",
  },
  { id: "S-32.5", apiName: "Owner", ...keyed("recordUi.search.ownedBy"), dataType: "ownerlookup" },
  {
    id: "S-32.1",
    apiName: "Created_By",
    ...keyed("recordUi.search.createdBy"),
    dataType: "ownerlookup",
  },
  {
    id: "S-32.2",
    apiName: "Created_Time",
    ...keyed("recordUi.search.createdDate"),
    dataType: "datetime",
  },
];

export interface SortOptionItem {
  id: string;
  label: string;
  labelKey: MessageKey;
  sort: SortSpec;
}

export const SORT_OPTIONS: readonly SortOptionItem[] = [
  {
    id: "Modified_Time",
    ...keyed("recordUi.search.modifiedTime"),
    sort: { field: "Modified_Time", order: "desc" },
  },
  {
    id: "Relevance",
    ...keyed("recordUi.search.relevance"),
    sort: { field: SEARCH_RELEVANCE_SORT_FIELD, order: "desc" },
  },
];

export const DEFAULT_PAGE_SIZE = 10;
export { MAX_SELECTED_COLUMNS } from "./column-limit";
