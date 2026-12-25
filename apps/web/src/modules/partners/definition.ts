import {
  DEAL_REGISTRATIONS,
  PARTNER_COMPANIES,
  PARTNER_CONTACT_FIELD,
  PARTNER_CONTACTS,
  PARTNER_FIELD,
  REGISTRATION_DECISION_FIELDS,
} from "@crm/core/records/partners";
import { Icons } from "@/components/ui/icon";
import { english } from "@/i18n/catalogs";
import { INVENTORY_OMITTED_FIELDS, inventoryScreenDefinition } from "../inventory/definition";
import {
  activityLists,
  attachmentsList,
  notesList,
  relatedRecordsList,
} from "../inventory/related-lists";
import type { ModuleScreenDefinition } from "../types";
import {
  dealRegistrationsListConfig,
  partnerCompaniesListConfig,
  partnerContactsListConfig,
} from "./list-config";

/** What a partner brought in, whether it is linked to the company or to one of its contacts. */
const broughtIn = (link: string, order: number) => [
  relatedRecordsList(DEAL_REGISTRATIONS, link, order),
  relatedRecordsList("Deals", link, order + 1),
  relatedRecordsList("Accounts", link, order + 2),
  relatedRecordsList("Leads", link, order + 3),
];

/** All three are built on first use, as the screens of Vendors are. */
export const partnerCompaniesScreenDefinition = (): ModuleScreenDefinition =>
  inventoryScreenDefinition({
    list: partnerCompaniesListConfig,
    navigation: { id: "partner-companies", icon: Icons.network, group: "prm" },
    searchColumns: ["Partner_Company_Name", "Email", "Phone", "Owner"],
    empty: english.partners.empty.companies,
    form: {
      countries: [{ field: "Country", state: "State" }],
      omitted: INVENTORY_OMITTED_FIELDS,
    },
    businessCard: ["Partner_Status", "Email", "Phone", "Primary_Contact", "Owner"],
    relatedLists: [
      notesList(PARTNER_COMPANIES),
      attachmentsList(PARTNER_COMPANIES, 2),
      relatedRecordsList(PARTNER_CONTACTS, PARTNER_FIELD, 3),
      ...broughtIn(PARTNER_FIELD, 4),
      ...activityLists(PARTNER_COMPANIES, 8),
    ],
  });

export const partnerContactsScreenDefinition = (): ModuleScreenDefinition =>
  inventoryScreenDefinition({
    list: partnerContactsListConfig,
    navigation: { id: "partner-contacts", icon: Icons.idCard, group: "prm" },
    searchColumns: ["Full_Name", PARTNER_FIELD, "Email", "Phone", "Owner"],
    empty: english.partners.empty.contacts,
    form: { omitted: [...INVENTORY_OMITTED_FIELDS, "Full_Name"] },
    notInline: ["Full_Name"],
    businessCard: [PARTNER_FIELD, "Email", "Phone", "Title", "Owner"],
    relatedLists: [
      notesList(PARTNER_CONTACTS),
      attachmentsList(PARTNER_CONTACTS, 2),
      ...broughtIn(PARTNER_CONTACT_FIELD, 3),
    ],
  });

export const dealRegistrationsScreenDefinition = (): ModuleScreenDefinition =>
  inventoryScreenDefinition({
    list: dealRegistrationsListConfig,
    navigation: { id: "deal-registrations", icon: Icons.fileCheck, group: "prm" },
    searchColumns: ["Registration_Name", PARTNER_FIELD, "Customer_Company", "Status", "Owner"],
    empty: english.partners.empty.registrations,
    form: { omitted: [...INVENTORY_OMITTED_FIELDS, ...REGISTRATION_DECISION_FIELDS] },
    notInline: REGISTRATION_DECISION_FIELDS,
    businessCard: ["Status", PARTNER_FIELD, "Customer_Company", "Amount", "Closing_Date"],
    relatedLists: [notesList(DEAL_REGISTRATIONS), attachmentsList(DEAL_REGISTRATIONS, 2)],
  });
