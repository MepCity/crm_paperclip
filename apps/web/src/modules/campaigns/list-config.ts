import type { ModuleListScreenConfig } from "@/components/records/list/module-list-screen";
import { english } from "@/i18n/catalogs";
import {
  moduleCreatePath,
  moduleDraftsPath,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordPath,
  moduleTagsPath,
} from "@/lib/crm-paths";
import { campaignsFilterGroups } from "./list-filters";

export const CAMPAIGNS_LIST_CURRENCY_CODE = "TRY";
export const CAMPAIGNS_EMPTY_TEXT = "No Campaigns found.";

/** Interim: Sort By contents were not opened; use field dictionary labels like Accounts. */
export const CAMPAIGNS_SORT_FIELD_LABELS = [
  "Actual Cost",
  "Budgeted Cost",
  "Campaign Name",
  "Campaign Owner",
  "Connected To",
  "Created By",
  "Created Time",
  "End Date",
  "Expected Response",
  "Expected Revenue",
  "Last Activity Time",
  "Modified By",
  "Modified Time",
  "Numbers sent",
  "Parent Campaign",
  "Start Date",
  "Status",
  "Tag",
  "Type",
] as const;

export const campaignsListPageConfig: ModuleListScreenConfig = {
  module: "Campaigns",
  linkField: "Campaign_Name",
  linkFieldLabel: "Campaign Name",
  pluralLabel: "Campaigns",
  singularLabel: "Campaign",
  createLabel: "Create Campaign",
  filterTitle: "Filter Campaigns by",
  filterGroups: campaignsFilterGroups,
  sortFieldLabels: CAMPAIGNS_SORT_FIELD_LABELS,
  pinnedViews: ["All Campaigns"],
  badgeColumn: false,
  inventory: {
    actions: [
      { id: "mass-transfer", label: english.records.chrome.massTransfer },
      { id: "mass-delete", label: english.records.actions.massDelete },
      { id: "mass-update", label: english.records.actions.massUpdate },
      { id: "tags", label: english.records.actions.manageTags },
      { id: "drafts", label: english.records.chrome.drafts },
      { id: "client-script", label: english.records.chrome.clientScript, laterModule: "M11" },
      { id: "export", label: english.records.transfer.exportItem.Campaigns },
      { id: "sheet", label: english.records.chrome.sheetView, laterModule: "P3" },
      {
        id: "print",
        label: english.records.chrome.printView,
        submenuIndicator: true,
        submenu: [
          { id: "print-default", label: english.records.chrome.printDefault, laterModule: "M6" },
          {
            id: "print-canvas",
            label: english.records.chrome.printCanvas,
            laterModule: "M6",
            accent: true,
          },
        ],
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
