import type { ModuleListScreenConfig } from "@/components/records/list/module-list-screen";
import { english } from "@/i18n/catalogs";
import {
  moduleCreatePath,
  moduleDraftsPath,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordPath,
} from "@/lib/crm-paths";
import { productsFilterGroups } from "./list-filters";

export const PRODUCTS_LIST_CURRENCY_CODE = "TRY";
export const PRODUCTS_EMPTY_TEXT = "No Products found.";

export const PRODUCTS_SORT_FIELD_LABELS = [
  "Commission Rate",
  "Created By",
  "Created Time",
  "Description",
  "Handler",
  "Last Activity Time",
  "Manufacturer",
  "Modified By",
  "Modified Time",
  "Product Active",
  "Product Category",
  "Product Code",
  "Product Name",
  "Product Owner",
  "Qty Ordered",
  "Quantity in Demand",
  "Quantity in Stock",
  "Reorder Level",
  "Sales End Date",
  "Sales Start Date",
  "Support End Date",
  "Support Start Date",
  "Tag",
  "Tax",
  "Taxable",
  "Unit Price",
  "Usage Unit",
] as const;

export const productsListPageConfig: ModuleListScreenConfig = {
  module: "Products",
  linkField: "Product_Name",
  linkFieldLabel: "Product Name",
  pluralLabel: "Products",
  singularLabel: "Product",
  createLabel: "Create Product",
  filterTitle: "Filter Products by",
  filterGroups: productsFilterGroups,
  sortFieldLabels: PRODUCTS_SORT_FIELD_LABELS,
  pinnedViews: ["All Products"],
  badgeColumn: false,
  cellCurrencyCode: PRODUCTS_LIST_CURRENCY_CODE,
  rowEditLink: true,
  emptyState: english.commerce.products,
  paths: {
    defaultList: moduleListDefaultPath,
    customList: moduleListCustomPath,
    record: moduleRecordPath,
    create: moduleCreatePath,
    drafts: moduleDraftsPath,
  },
};
