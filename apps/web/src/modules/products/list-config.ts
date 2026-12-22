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
  zeroState: {
    description: english.commerce.products.zeroDescription,
    createLabel: "Create",
    importLabel: "Import",
    importLaterModule: "M6",
  },
  inventory: {
    createItems: [
      {
        id: "import",
        label: english.records.transfer.importItem.Products,
        laterModule: "M6",
        onAction: () => {},
      },
    ],
    actions: [
      { id: "mass-transfer", label: english.records.chrome.massTransfer },
      { id: "mass-delete", label: english.records.actions.massDelete },
      { id: "mass-update", label: english.records.actions.massUpdate },
      { id: "tags", label: english.records.actions.manageTags },
      { id: "drafts", label: english.records.chrome.drafts },
      { id: "export", label: english.records.transfer.exportItem.Products },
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
