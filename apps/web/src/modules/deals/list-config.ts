import type { ModuleListScreenConfig } from "@/components/records/list/module-list-screen";
import {
  moduleCreatePath,
  moduleDraftsPath,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordPath,
  moduleTagsPath,
} from "@/lib/crm-paths";
import { buildDealsBoardProps, DealsBoard } from "./deals-board";
import { dealsBoardToolbar } from "./deals-kanban-toolbar";
import { dealsFilterGroups } from "./list-filters";
import { dealsListQueryConfig } from "./list-query-config";

export { DEALS_SORT_FIELD_LABELS } from "./list-query-config";

export const DEALS_LIST_CURRENCY_CODE = "TRY";

export const dealsListPageConfig: ModuleListScreenConfig = {
  ...dealsListQueryConfig,
  board: buildDealsBoardProps,
  boardComponent: DealsBoard,
  boardToolbar: dealsBoardToolbar,
  pluralLabel: "Deals",
  singularLabel: "Deal",
  createLabel: "Create Deal",
  filterTitle: "Filter Deals by",
  filterGroups: dealsFilterGroups,
  pinnedViews: ["All Deals"],
  cellCurrencyCode: DEALS_LIST_CURRENCY_CODE,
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
