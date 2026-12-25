import { english } from "@/i18n/catalogs";
import type { ListQueryConfig } from "@/lib/records/list-page-query";

export const salesOrdersListConfig = {
  module: "Sales_Orders",
  linkField: "Subject",
  linkFieldLabel: english.metadata.fields.Subject,
  sortFieldLabels: [
    "Account Name",
    "Contact Name",
    "Created Time",
    "Deal Name",
    "Due Date",
    "Grand Total",
    "Modified Time",
    "SO Number",
    "Sales Order Owner",
    "Status",
    "Subject",
  ],
} as const satisfies ListQueryConfig;
