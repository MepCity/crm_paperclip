import { Icons } from "@/components/ui/icon";
import { englishCrm } from "../leads/crm-i18n";
import type { ModuleScreenDefinition } from "../types";
import { ContactRecordScreen } from "./contact-record-screen";
import {
  buildContactsBusinessCardFields,
  buildContactsDetailSections,
} from "./contacts-detail-sections";
import { contactsDetailTexts } from "./contacts-detail-texts";
import { CONTACTS_FORM_INFORMATION_COLUMNS, contactsFormRules } from "./contacts-form-rules";
import { isContactInlineEditable } from "./contacts-inline-edit";
import { formatContactsLastUpdateLabel } from "./contacts-last-update";
import { contactsRecordHeaderIdentity } from "./contacts-record-header";
import {
  CONTACTS_DELETE_CONFIRM_MESSAGE,
  CONTACTS_DELETE_CONFIRM_TITLE,
} from "./contacts-record-more-options";
import { CONTACTS_LIST_CURRENCY_CODE, contactsListPageConfig } from "./list-config";
import { buildContactsFilterGroups } from "./list-filters";

export const contactsMergeDefinition = {
  criterionFields: ["First_Name", "Last_Name", "Email", "Phone", "Mobile", "Account_Name"],
  matchingColumns: [
    "Full_Name",
    "Account_Name",
    "Email",
    "Phone",
    "Mobile",
    "Created_Time",
    "Modified_Time",
    "Owner",
  ],
} as const;

export const contactsScreenDefinition: ModuleScreenDefinition = {
  apiName: "Contacts",
  tab: "Contacts",
  singularLabel: "Contact",
  pluralLabel: "Contacts",
  pageTitle: "Contacts",
  navigation: { id: "contacts", icon: Icons.circleUser },
  search: { secondaryFields: ["Email", "Phone"] },
  list: contactsListPageConfig,
  listCurrencyCode: CONTACTS_LIST_CURRENCY_CODE,
  searchColumns: ["Full_Name", "Account_Name", "Email", "Phone", "Owner"],
  merge: contactsMergeDefinition,
  buildFilterGroups: buildContactsFilterGroups,
  form: {
    rules: contactsFormRules,
    fallbackColumns: { "Contact Information": CONTACTS_FORM_INFORMATION_COLUMNS },
    inventoryChrome: true,
    profileImageLaterModule: "M6",
  },
  detail: {
    ...contactsDetailTexts(englishCrm),
    Screen: ContactRecordScreen,
    header: contactsRecordHeaderIdentity,
    businessCard: buildContactsBusinessCardFields,
    sections: buildContactsDetailSections,
    inlineEditable: isContactInlineEditable,
    lastUpdate: formatContactsLastUpdateLabel,
    lastUpdatePlacement: "tab-row",
    deleteTitle: CONTACTS_DELETE_CONFIRM_TITLE,
    deleteMessage: CONTACTS_DELETE_CONFIRM_MESSAGE,
    loadingAttributes: { "data-contact-record-loading": true },
  },
};
