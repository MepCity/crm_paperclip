import type { ListQueryConfig } from "@/lib/records/list-page-query";

export const LEADS_MODULE = "Leads";

/** Sort By field labels, in the screen order recorded in list-views.md › Sorting. */
export const LEADS_SORT_FIELD_LABELS = [
  "Address - City",
  "Address - Country / Region",
  "Address - Flat / House No./ Building / Apartment Name",
  "Address - Latitude",
  "Address - Longitude",
  "Address - State / Province",
  "Address - Street Address",
  "Address - Zip / Postal Code",
  "Annual Revenue",
  "Company",
  "Created By",
  "Created Time",
  "Distance",
  "Email",
  "Email Opt Out",
  "Fax",
  "First Name",
  "Industry",
  "Last Activity Time",
  "Last Name",
  "Lead Conversion Time",
  "Lead Name",
  "Lead Owner",
  "Lead Source",
  "Lead Status",
  "Mobile",
  "Modified By",
  "Modified Time",
  "No. of Employees",
  "Phone",
  "Rating",
  "Salutation",
  "Secondary Email",
  "Skype ID",
  "Title",
  "Twitter",
  "Unsubscribed Mode",
  "Unsubscribed Time",
  "Website",
] as const;

export const leadsListQueryConfig = {
  module: LEADS_MODULE,
  linkField: "Full_Name",
  // The reference names the record title field "Lead Name" in Sort By.
  linkFieldLabel: "Lead Name",
  sortFieldLabels: LEADS_SORT_FIELD_LABELS,
} satisfies ListQueryConfig;
