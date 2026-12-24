import type { ModuleListScreenConfig } from "@/components/records/list/module-list-screen";
import { english } from "@/i18n/catalogs";
import {
  moduleCreatePath,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordPath,
} from "@/lib/crm-paths";
import { quotesFilterGroups } from "./list-filters";
import { QuotesOverview } from "./quotes-overview";

export const QUOTES_LIST_CURRENCY_CODE = "TRY";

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
  badgeColumn: false,
  overview: QuotesOverview,
  emptyState: english.commerce.quotes,
  paths: {
    defaultList: moduleListDefaultPath,
    customList: moduleListCustomPath,
    record: moduleRecordPath,
    create: moduleCreatePath,
  },
};
