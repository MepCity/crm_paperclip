import { Icons } from "@/components/ui/icon";
import { englishCrm } from "../leads/crm-i18n";
import type { ModuleScreenDefinition } from "../types";
import { AccountRecordScreen } from "./account-record-screen";
import {
  buildAccountsBusinessCardFields,
  buildAccountsDetailSections,
} from "./accounts-detail-sections";
import { accountsDetailTexts } from "./accounts-detail-texts";
import { ACCOUNTS_FORM_INFORMATION_COLUMNS, accountsFormRules } from "./accounts-form-rules";
import { isAccountInlineEditable } from "./accounts-inline-edit";
import { formatAccountsLastUpdateLabel } from "./accounts-last-update";
import { AccountBuildingPlaceholder, accountsRecordHeaderIdentity } from "./accounts-record-header";
import {
  ACCOUNTS_DELETE_CONFIRM_MESSAGE,
  ACCOUNTS_DELETE_CONFIRM_TITLE,
} from "./accounts-record-more-options";
import { ACCOUNTS_LIST_CURRENCY_CODE, accountsListPageConfig } from "./list-config";
import { buildAccountsFilterGroups } from "./list-filters";

export const accountsMergeDefinition = {
  criterionFields: ["Account_Name", "Phone", "Website", "Account_Number"],
  matchingColumns: [
    "Account_Name",
    "Phone",
    "Website",
    "Account_Number",
    "Created_Time",
    "Modified_Time",
    "Owner",
  ],
} as const;

export const accountsScreenDefinition: ModuleScreenDefinition = {
  apiName: "Accounts",
  tab: "Accounts",
  singularLabel: "Account",
  pluralLabel: "Accounts",
  pageTitle: "Accounts",
  navigation: { id: "accounts", icon: Icons.building },
  search: { secondaryFields: ["Phone", "Website"] },
  list: accountsListPageConfig,
  listCurrencyCode: ACCOUNTS_LIST_CURRENCY_CODE,
  searchColumns: ["Account_Name", "Phone", "Website", "Owner"],
  merge: accountsMergeDefinition,
  buildFilterGroups: buildAccountsFilterGroups,
  form: {
    rules: accountsFormRules,
    fallbackColumns: { "Account Information": ACCOUNTS_FORM_INFORMATION_COLUMNS },
    inventoryChrome: true,
    profileImageLaterModule: "M6",
    profileImageIcon: AccountBuildingPlaceholder,
    recordPickerChrome: "observed",
  },
  detail: {
    ...accountsDetailTexts(englishCrm),
    Screen: AccountRecordScreen,
    header: accountsRecordHeaderIdentity,
    portraitIcon: AccountBuildingPlaceholder,
    businessCard: buildAccountsBusinessCardFields,
    sections: buildAccountsDetailSections,
    inlineEditable: isAccountInlineEditable,
    lastUpdate: formatAccountsLastUpdateLabel,
    lastUpdatePlacement: "tab-row",
    deleteTitle: ACCOUNTS_DELETE_CONFIRM_TITLE,
    deleteMessage: ACCOUNTS_DELETE_CONFIRM_MESSAGE,
    loadingAttributes: { "data-account-record-loading": true },
    linkedContactSummary: true,
  },
};
