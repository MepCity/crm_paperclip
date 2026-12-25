import { english } from "@/i18n/catalogs";
import type { ListQueryConfig } from "@/lib/records/list-page-query";

export const vendorsListConfig = {
  module: "Vendors",
  linkField: "Vendor_Name",
  linkFieldLabel: english.metadata.fields.Vendor_Name,
  sortFieldLabels: [
    "Category",
    "Created Time",
    "Email",
    "GL Account",
    "Modified Time",
    "Phone",
    "Vendor Name",
    "Vendor Owner",
    "Website",
  ],
} as const satisfies ListQueryConfig;
