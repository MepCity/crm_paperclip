import type { ModuleListScreenConfig } from "@/components/records/list/module-list-screen";
import {
  moduleCreatePath,
  moduleDraftsPath,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordPath,
  moduleTagsPath,
} from "@/lib/crm-paths";
import { englishCrm } from "../leads/crm-i18n";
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
  inventory: {
    // The board's menu was observed and ends after Export; the rows other tables add below or
    // beside it (client script, sheet, print) stay with the table.
    actions: [
      { id: "mass-transfer", label: englishCrm("records.chrome.massTransfer") },
      { id: "mass-delete", label: englishCrm("records.actions.massDelete") },
      { id: "mass-update", label: englishCrm("records.actions.massUpdate") },
      { id: "tags", label: englishCrm("records.actions.manageTags") },
      { id: "drafts", label: englishCrm("records.chrome.drafts") },
      { id: "mass-email", label: englishCrm("records.chrome.massEmail"), laterModule: "M10" },
      { id: "deduplicate", label: englishCrm("crm.list.deduplicateDeals") },
      {
        id: "client-script",
        label: englishCrm("records.chrome.clientScript"),
        laterModule: "M11",
        tableOnly: true,
      },
      { id: "export", label: englishCrm("records.transfer.exportItem.Deals") },
      {
        id: "sheet",
        label: englishCrm("records.chrome.sheetView"),
        laterModule: "P3",
        tableOnly: true,
      },
      {
        id: "print",
        label: englishCrm("records.chrome.printView"),
        submenuIndicator: true,
        tableOnly: true,
      },
    ],
  },
  paths: {
    defaultList: moduleListDefaultPath,
    customList: moduleListCustomPath,
    record: moduleRecordPath,
    create: moduleCreatePath,
    tags: moduleTagsPath,
    drafts: moduleDraftsPath,
  },
};
