import { english } from "@/i18n/catalogs";
import type { ListQueryConfig } from "@/lib/records/list-page-query";

export const purchaseOrdersListConfig = {
  module: "Purchase_Orders",
  linkField: "Subject",
  linkFieldLabel: english.metadata.fields.Subject,
  sortFieldLabels: [
    "Contact Name",
    "Created Time",
    "Due Date",
    "Grand Total",
    "Modified Time",
    "PO Date",
    "PO Number",
    "Purchase Order Owner",
    "Status",
    "Subject",
    "Vendor Name",
  ],
} as const satisfies ListQueryConfig;
