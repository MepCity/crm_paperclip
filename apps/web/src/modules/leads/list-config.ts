import type { ModuleListScreenConfig } from "@/components/records/list/module-list-screen";
import {
  moduleCreatePath,
  moduleDraftsPath,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordPath,
  moduleTagsPath,
} from "@/lib/crm-paths";
import { leadsFilterGroups } from "./list-filters";
import { leadsListQueryConfig } from "./list-query-config";

export { LEADS_MODULE, LEADS_SORT_FIELD_LABELS } from "./list-query-config";

/** ISO 4217 code for currency filter rows; list cells use the same interim default. */
export const LEADS_LIST_CURRENCY_CODE = "TRY";

export const leadsListPageConfig: ModuleListScreenConfig = {
  ...leadsListQueryConfig,
  pluralLabel: "Leads",
  singularLabel: "Lead",
  createLabel: "Create Lead",
  filterTitle: "Filter Leads by",
  filterGroups: leadsFilterGroups,
  /**
   * Actions menu rows in the order the reference list screen shows them; rows of later modules
   * stay inert, and the rows Module 1 delivered without a handler keep that boundary.
   */
  paths: {
    defaultList: moduleListDefaultPath,
    customList: moduleListCustomPath,
    record: moduleRecordPath,
    create: moduleCreatePath,
    tags: moduleTagsPath,
    drafts: moduleDraftsPath,
  },
};
