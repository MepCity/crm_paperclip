import type { ListQueryConfig } from "@/lib/records/list-page-query";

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

export const quotesListQueryConfig = {
  module: "Quotes",
  linkField: "Subject",
  linkFieldLabel: "Subject",
  sortFieldLabels: QUOTES_SORT_FIELD_LABELS,
} satisfies ListQueryConfig;
