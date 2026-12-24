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

export const DEALS_LIST_CURRENCY_CODE = "TRY";

/** Interim: Sort By contents were not opened; use field dictionary labels like Leads, Contacts, Accounts. */
export const DEALS_SORT_FIELD_LABELS = [
  "Account Name",
  "Amount",
  "Campaign Source",
  "Change Log Time",
  "Closing Date",
  "Connected To",
  "Contact Name",
  "Created By",
  "Created Time",
  "Deal Name",
  "Deal Owner",
  "Description",
  "Expected Revenue",
  "Last Activity Time",
  "Lead Conversion Time",
  "Lead Source",
  "Locked",
  "Modified By",
  "Modified Time",
  "Next Step",
  "Overall Sales Duration",
  "Probability (%)",
  "Reason For Loss",
  "Record Id",
  "Sales Cycle Duration",
  "Stage",
  "Stage Modified Time",
  "Tag",
  "Type",
] as const;

export const dealsListPageConfig: ModuleListScreenConfig = {
  module: "Deals",
  defaultPresentation: "board",
  board: buildDealsBoardProps,
  boardComponent: DealsBoard,
  boardToolbar: dealsBoardToolbar,
  linkField: "Deal_Name",
  linkFieldLabel: "Deal Name",
  pluralLabel: "Deals",
  singularLabel: "Deal",
  createLabel: "Create Deal",
  filterTitle: "Filter Deals by",
  filterGroups: dealsFilterGroups,
  sortFieldLabels: DEALS_SORT_FIELD_LABELS,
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
