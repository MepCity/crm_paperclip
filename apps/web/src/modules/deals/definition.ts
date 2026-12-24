import { Icons } from "@/components/ui/icon";
import { englishCrm } from "../leads/crm-i18n";
import type { ModuleScreenDefinition } from "../types";
import { dealProjectCommands } from "./deal-project-command";
import { DealRecordScreen } from "./deal-record-screen";
import { buildDealsBusinessCardFields, buildDealsDetailSections } from "./deals-detail-sections";
import { dealsDetailTexts } from "./deals-detail-texts";
import { DEALS_FORM_INFORMATION_COLUMNS, dealsFormRules } from "./deals-form-rules";
import { isDealInlineEditable } from "./deals-inline-edit";
import { formatDealsLastUpdateLabel } from "./deals-last-update";
import { dealsRecordHeaderIdentity } from "./deals-record-header";
import { DEALS_LIST_CURRENCY_CODE, dealsListPageConfig } from "./list-config";
import { buildDealsFilterGroups } from "./list-filters";

export const dealsMergeDefinition = {
  criterionFields: ["Deal_Name", "Account_Name", "Contact_Name"],
  matchingColumns: [
    "Deal_Name",
    "Account_Name",
    "Contact_Name",
    "Amount",
    "Stage",
    "Closing_Date",
    "Owner",
  ],
  // The stage comes with the pipeline, the currency and the expected revenue with the amount.
  fixedFields: [
    ...["Stage", "Closing_Date", "Probability", "Expected_Revenue", "Reason_For_Loss__s"],
    "Currency",
  ],
  openStagesOnly: true,
} as const;

export const dealsScreenDefinition: ModuleScreenDefinition = {
  apiName: "Deals",
  tab: "Deals",
  singularLabel: "Deal",
  pluralLabel: "Deals",
  pageTitle: "Deals",
  navigation: { id: "deals", icon: Icons.wallet },
  list: dealsListPageConfig,
  listCurrencyCode: DEALS_LIST_CURRENCY_CODE,
  searchColumns: [
    "Deal_Name",
    "Amount",
    "Stage",
    "Closing_Date",
    "Account_Name",
    "Contact_Name",
    "Owner",
  ],
  merge: dealsMergeDefinition,
  buildFilterGroups: buildDealsFilterGroups,
  form: {
    rules: dealsFormRules,
    fallbackColumns: { "Deal Information": DEALS_FORM_INFORMATION_COLUMNS },
    inventoryChrome: true,
    inventoryFooterPinned: true,
  },
  detail: {
    ...dealsDetailTexts(englishCrm),
    Screen: DealRecordScreen,
    header: dealsRecordHeaderIdentity,
    headerCurrency: true,
    hasPortrait: false,
    recordNavigation: false,
    recordCommands: dealProjectCommands,
    businessCard: buildDealsBusinessCardFields,
    sections: buildDealsDetailSections,
    inlineEditable: isDealInlineEditable,
    lastUpdate: formatDealsLastUpdateLabel,
    lastUpdatePlacement: "tab-row",
    deleteTitle: "Delete Deal",
    deleteMessage: "Are you sure you want to delete this Deal?",
    loadingAttributes: { "data-deal-record-loading": true },
  },
};
