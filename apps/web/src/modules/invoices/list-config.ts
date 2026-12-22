import type { ModuleListScreenConfig } from "@/components/records/list/module-list-screen";
import { english } from "@/i18n/catalogs";
import {
  moduleCreatePath,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordPath,
} from "@/lib/crm-paths";
import { invoicesFilterGroups } from "./list-filters";

export const INVOICES_LIST_CURRENCY_CODE = "TRY";
export const INVOICES_EMPTY_HEADING = english.commerce.invoices.emptyHeading;
export const INVOICES_EMPTY_TEXT = "No Invoices found.";
export const INVOICES_EMPTY_DESCRIPTION = english.commerce.invoices.emptyDescription;

/** Interim: Sort By contents were not observable (empty reference list); field labels from metadata. */
export const INVOICES_SORT_FIELD_LABELS = [
  "Account Name",
  "Contact Name",
  "Created Time",
  "Due Date",
  "Grand Total",
  "Invoice Date",
  "Invoice Number",
  "Invoice Owner",
  "Modified Time",
  "Status",
  "Subject",
] as const;

export const invoicesListPageConfig: ModuleListScreenConfig = {
  module: "Invoices",
  linkField: "Subject",
  linkFieldLabel: "Subject",
  pluralLabel: "Invoices",
  singularLabel: "Invoice",
  createLabel: "Create Invoice",
  filterTitle: "Filter Invoices by",
  filterGroups: invoicesFilterGroups,
  sortFieldLabels: INVOICES_SORT_FIELD_LABELS,
  pinnedViews: ["All Invoices"],
  emptyState: { heading: INVOICES_EMPTY_HEADING, text: INVOICES_EMPTY_DESCRIPTION },
  badgeColumn: false,
  inventory: {
    actions: [
      { id: "mass-transfer", label: english.records.chrome.massTransfer },
      { id: "mass-delete", label: english.records.actions.massDelete },
      { id: "mass-update", label: english.records.actions.massUpdate },
      { id: "tags", label: english.records.actions.manageTags },
      { id: "export", label: english.commerce.labels.exportInvoices },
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
