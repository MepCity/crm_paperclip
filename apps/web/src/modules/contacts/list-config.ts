import type { ModuleListScreenConfig } from "@/components/records/list/module-list-screen";
import {
  moduleCreatePath,
  moduleDraftsPath,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordPath,
  moduleTagsPath,
} from "@/lib/crm-paths";
import { contactsFilterGroups } from "./list-filters";
import { contactsListQueryConfig } from "./list-query-config";

export { CONTACTS_SORT_FIELD_LABELS } from "./list-query-config";

export const CONTACTS_LIST_CURRENCY_CODE = "TRY";
export const contactsListPageConfig: ModuleListScreenConfig = {
  ...contactsListQueryConfig,
  pluralLabel: "Contacts",
  singularLabel: "Contact",
  createLabel: "Create Contact",
  filterTitle: "Filter Contacts by",
  filterGroups: contactsFilterGroups,
  paths: {
    defaultList: moduleListDefaultPath,
    customList: moduleListCustomPath,
    record: moduleRecordPath,
    create: moduleCreatePath,
    tags: moduleTagsPath,
    drafts: moduleDraftsPath,
  },
};
