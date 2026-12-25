import type { ListQueryConfig } from "@/lib/records/list-page-query";

/** Interim: Sort By contents were not opened; use field dictionary labels like Leads, Contacts, Accounts. */
export const DEALS_SORT_FIELD_LABELS = [
  "Account Name",
  "Amount",
  "Campaign Source",
  "Change Log Time",
  "Closing Date",
  "Connected To",
  "Contact Name",
  "Created By",
  "Created Time",
  "Deal Name",
  "Deal Owner",
  "Description",
  "Expected Revenue",
  "Last Activity Time",
  "Lead Conversion Time",
  "Lead Source",
  "Locked",
  "Modified By",
  "Modified Time",
  "Next Step",
  "Overall Sales Duration",
  "Probability (%)",
  "Reason For Loss",
  "Record Id",
  "Sales Cycle Duration",
  "Stage",
  "Stage Modified Time",
  "Tag",
  "Type",
] as const;

export const dealsListQueryConfig = {
  module: "Deals",
  defaultPresentation: "board",
  linkField: "Deal_Name",
  linkFieldLabel: "Deal Name",
  sortFieldLabels: DEALS_SORT_FIELD_LABELS,
} satisfies ListQueryConfig;
