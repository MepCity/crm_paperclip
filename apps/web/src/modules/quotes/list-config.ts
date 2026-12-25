import type { ModuleListScreenConfig } from "@/components/records/list/module-list-screen";
import { english } from "@/i18n/catalogs";
import {
  moduleCreatePath,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordPath,
} from "@/lib/crm-paths";
import { quotesFilterGroups } from "./list-filters";
import { quotesListQueryConfig } from "./list-query-config";
import { QuotesOverview } from "./quotes-overview";

export { QUOTES_SORT_FIELD_LABELS } from "./list-query-config";

export const QUOTES_LIST_CURRENCY_CODE = "TRY";

export const quotesListPageConfig: ModuleListScreenConfig = {
  ...quotesListQueryConfig,
  pluralLabel: "Quotes",
  singularLabel: "Quote",
  createLabel: "Create Quote",
  filterTitle: "Filter Quotes by",
  filterGroups: quotesFilterGroups,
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
