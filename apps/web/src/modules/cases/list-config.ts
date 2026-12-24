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
  emptyState: english.commerce.cases,
  paths: {
    defaultList: moduleListDefaultPath,
    customList: moduleListCustomPath,
    record: moduleRecordPath,
    create: moduleCreatePath,
    drafts: moduleDraftsPath,
  },
};
