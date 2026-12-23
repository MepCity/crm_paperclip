import type { ModuleListScreenConfig } from "@/components/records/list/module-list-screen";
import { english } from "@/i18n/catalogs";
import {
  moduleCreatePath,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordPath,
} from "@/lib/crm-paths";
import { quotesFilterGroups } from "./list-filters";

export const QUOTES_LIST_CURRENCY_CODE = "TRY";
export const QUOTES_EMPTY_HEADING = english.commerce.quotes.emptyHeading;
export const QUOTES_EMPTY_TEXT = "No Quotes found.";
export const QUOTES_EMPTY_DESCRIPTION = english.commerce.quotes.emptyDescription;

/** Interim: Sort By contents were not observable (empty reference list); field labels from metadata. */
export const QUOTES_SORT_FIELD_LABELS = [
  "Account Name",
  "Contact Name",
  "Created Time",
  "Deal Name",
  "Grand Total",
  "Modified Time",
  "Quote Number",
  "Quote Owner",
  "Quote Stage",
  "Subject",
  "Valid Until",
] as const;

export const quotesListPageConfig: ModuleListScreenConfig = {
  module: "Quotes",
  linkField: "Subject",
  linkFieldLabel: "Subject",
  pluralLabel: "Quotes",
  singularLabel: "Quote",
  createLabel: "Create Quote",
  filterTitle: "Filter Quotes by",
  filterGroups: quotesFilterGroups,
  sortFieldLabels: QUOTES_SORT_FIELD_LABELS,
  pinnedViews: ["All Quotes"],
  emptyState: { heading: QUOTES_EMPTY_HEADING, text: QUOTES_EMPTY_DESCRIPTION },
  badgeColumn: false,
  inventory: {
    // The reference Quotes menu offers no mass transfer, delete or update (live check, list menu).
    actions: [
      { id: "tags", label: english.records.actions.manageTags },
      { id: "drafts", label: english.records.chrome.drafts },
      { id: "client-script", label: english.records.chrome.clientScript, laterModule: "M11" },
      { id: "export", label: english.commerce.labels.exportQuotes },
      { id: "print", label: english.records.chrome.printView, submenuIndicator: true },
    ],
  },
  paths: {
    defaultList: moduleListDefaultPath,
    customList: moduleListCustomPath,
    record: moduleRecordPath,
    create: moduleCreatePath,
  },
};
