import type { ModuleListScreenConfig } from "@/components/records/list/module-list-screen";
import { english } from "@/i18n/catalogs";
import {
  moduleCreatePath,
  moduleDraftsPath,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordPath,
} from "@/lib/crm-paths";
import { casesFilterGroups } from "./list-filters";

export const CASES_LIST_CURRENCY_CODE = "TRY";
export const CASES_EMPTY_TEXT = "No Cases found.";

/** Interim: Sort By contents were not opened; use field dictionary labels like Accounts. */
export const CASES_SORT_FIELD_LABELS = [
  "Account Name",
  "Case Number",
  "Case Origin",
  "Case Owner",
  "Case Reason",
  "Comments",
  "Connected To",
  "Created By",
  "Created Time",
  "Deal Name",
  "Description",
  "Email",
  "Internal Comments",
  "Last Activity Time",
  "Modified By",
  "Modified Time",
  "No. of comments",
  "Phone",
  "Priority",
  "Product Name",
  "Related To",
  "Reported By",
  "Solution",
  "Status",
  "Subject",
  "Tag",
  "Type",
] as const;

export const casesListPageConfig: ModuleListScreenConfig = {
  module: "Cases",
  linkField: "Subject",
  linkFieldLabel: "Subject",
  pluralLabel: "Cases",
  singularLabel: "Case",
  createLabel: "Create Case",
  filterTitle: "Filter Cases by",
  filterGroups: casesFilterGroups,
  sortFieldLabels: CASES_SORT_FIELD_LABELS,
  pinnedViews: ["All Cases"],
  badgeColumn: false,
  inventory: {
    actions: [
      { id: "mass-transfer", label: english.records.chrome.massTransfer },
      { id: "mass-delete", label: english.records.actions.massDelete },
      { id: "mass-update", label: english.records.actions.massUpdate },
      { id: "tags", label: english.records.actions.manageTags },
      { id: "drafts", label: english.records.chrome.drafts },
      { id: "mass-email", label: english.records.chrome.massEmail, laterModule: "M10" },
      { id: "approve", label: english.work.labels.approveCases },
      { id: "client-script", label: english.records.chrome.clientScript, laterModule: "M11" },
      { id: "export", label: english.records.transfer.exportItem.Cases },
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
    drafts: moduleDraftsPath,
  },
};
