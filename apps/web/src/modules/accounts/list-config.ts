import type { ModuleListScreenConfig } from "@/components/records/list/module-list-screen";
import {
  moduleCreatePath,
  moduleDraftsPath,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordPath,
  moduleTagsPath,
} from "@/lib/crm-paths";
import { accountsFilterGroups } from "./list-filters";
import { accountsListQueryConfig } from "./list-query-config";

export { ACCOUNTS_SORT_FIELD_LABELS } from "./list-query-config";

export const ACCOUNTS_LIST_CURRENCY_CODE = "TRY";

export const accountsListPageConfig: ModuleListScreenConfig = {
  ...accountsListQueryConfig,
  pluralLabel: "Accounts",
  singularLabel: "Account",
  createLabel: "Create Account",
  filterTitle: "Filter Accounts by",
  filterGroups: accountsFilterGroups,
  pinnedViews: ["All Accounts", "All Locked Accounts"],
  phoneCall: true,
  linkWebsite: true,
  badgeColumn: false,
  paths: {
    defaultList: moduleListDefaultPath,
    customList: moduleListCustomPath,
    record: moduleRecordPath,
    create: moduleCreatePath,
    tags: moduleTagsPath,
    drafts: moduleDraftsPath,
  },
};
