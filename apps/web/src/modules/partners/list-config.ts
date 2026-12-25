import {
  DEAL_REGISTRATIONS,
  PARTNER_COMPANIES,
  PARTNER_CONTACTS,
} from "@crm/core/records/partners";
import { english } from "@/i18n/catalogs";
import type { ListQueryConfig } from "@/lib/records/list-page-query";

export const partnerCompaniesListConfig = {
  module: PARTNER_COMPANIES,
  linkField: "Partner_Company_Name",
  linkFieldLabel: english.metadata.fields.Partner_Company_Name,
  sortFieldLabels: [
    "Created Time",
    "Email",
    "Modified Time",
    "Partner Company Name",
    "Partner Company Owner",
    "Partner Status",
    "Phone",
    "Website",
  ],
} as const satisfies ListQueryConfig;

export const partnerContactsListConfig = {
  module: PARTNER_CONTACTS,
  linkField: "Full_Name",
  linkFieldLabel: english.metadata.fields.Full_Name,
  sortFieldLabels: [
    "Created Time",
    "Email",
    "First Name",
    "Last Name",
    "Modified Time",
    "Partner Contact Owner",
    "Phone",
    "Title",
  ],
} as const satisfies ListQueryConfig;

export const dealRegistrationsListConfig = {
  module: DEAL_REGISTRATIONS,
  linkField: "Registration_Name",
  linkFieldLabel: english.metadata.fields.Registration_Name,
  sortFieldLabels: [
    "Amount",
    "Closing Date",
    "Created Time",
    "Customer Company",
    "Modified Time",
    "Registration Name",
    "Status",
  ],
} as const satisfies ListQueryConfig;
