import type { FieldDataType, ModuleApiName, SortSpec } from "@crm/core/records";
import type { ModuleKey } from "@/components/ui/later-module";
import { english, type MessageKey, translator } from "@/i18n/catalogs";
import { isModuleRegistered, moduleScreens, resolveModuleLaterKey } from "@/modules/registry";
import type { ModuleScreenDefinition } from "@/modules/types";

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
  { id: "S-31.1", moduleApiName: "Contacts", label: english.metadata.modules.Contacts.plural },
  { id: "S-31.2", moduleApiName: "Accounts", label: english.metadata.modules.Accounts.plural },
  { id: "S-31.3", moduleApiName: "Tasks", label: english.metadata.modules.Tasks.plural },
  { id: "S-31.4", moduleApiName: "Leads", label: english.metadata.modules.Leads.plural },
  { id: "S-31.5", moduleApiName: "Deals", label: english.metadata.modules.Deals.plural },
  { id: "S-31.6", moduleApiName: "Events", label: english.metadata.modules.Meetings.plural },
  { id: "S-31.7", moduleApiName: "Calls", label: english.metadata.modules.Calls.plural },
  { id: "S-31.8", moduleApiName: "Products", label: english.metadata.modules.Products.plural },
];

export function getDocumentedModuleFilterItems(
  definitions: readonly ModuleScreenDefinition[] = moduleScreens,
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

  return [...documented, ...extraItems];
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
    id: "Created_Time",
    ...keyed("recordUi.search.createdTime"),
    sort: { field: "Created_Time", order: "desc" },
  },
  { id: "Owner", ...keyed("recordUi.search.owner"), sort: { field: "Owner", order: "asc" } },
  {
    id: "Created_By",
    ...keyed("recordUi.search.createdBy"),
    sort: { field: "Created_By", order: "asc" },
  },
  {
    id: "Modified_By",
    ...keyed("recordUi.search.modifiedBy"),
    sort: { field: "Modified_By", order: "asc" },
  },
];

export const NOTES_CARD_COLUMNS = [
  { id: "S-25.Notes.1", ...keyed("recordUi.search.noteOwner") },
  { id: "S-25.Notes.2", ...keyed("recordUi.search.noteTitle") },
  { id: "S-25.Notes.3", ...keyed("recordUi.search.noteContent") },
  { id: "S-25.Notes.4", ...keyed("recordUi.search.createdTime") },
];

export const DEFAULT_PAGE_SIZE = 10;
export { MAX_SELECTED_COLUMNS } from "./column-limit";
