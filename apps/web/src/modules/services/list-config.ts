import { english } from "@/i18n/catalogs";
import type { ListQueryConfig } from "@/lib/records/list-page-query";

export const servicesListConfig = {
  module: "Services__s",
  linkField: "Service_Name",
  linkFieldLabel: english.metadata.fields.Service_Name,
  sortFieldLabels: [
    "Created Time",
    "Duration (Minutes)",
    "Modified Time",
    "Price",
    "Service Name",
    "Service Owner",
  ],
  presentations: ["table"],
} as const satisfies ListQueryConfig;
