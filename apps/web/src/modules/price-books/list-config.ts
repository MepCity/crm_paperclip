import { english } from "@/i18n/catalogs";
import type { ListQueryConfig } from "@/lib/records/list-page-query";

export const priceBooksListConfig = {
  module: "Price_Books",
  linkField: "Price_Book_Name",
  linkFieldLabel: english.metadata.fields.Price_Book_Name,
  sortFieldLabels: [
    "Active",
    "Created Time",
    "Modified Time",
    "Price Book Name",
    "Price Book Owner",
    "Pricing Model",
  ],
} as const satisfies ListQueryConfig;
