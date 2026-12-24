import { Icons } from "@/components/ui/icon";
import type { ModuleScreenDefinition } from "../types";
import { englishCrm } from "./crm-i18n";
import { LeadRecordScreen } from "./lead-record-screen";
import { LeadStatusRibbonSection } from "./lead-status-ribbon-section";
import { buildLeadsBusinessCardFields, buildLeadsDetailSections } from "./leads-detail-sections";
import { leadsDetailTexts } from "./leads-detail-texts";
import { leadsFormRules } from "./leads-form-rules";
import { isLeadInlineEditable } from "./leads-inline-edit";
import { formatLeadsLastUpdateLabel } from "./leads-last-update";
import { leadsRecordHeaderIdentity } from "./leads-record-header";
import { readLeadStatusValue } from "./leads-status-ribbon";
import { LEADS_LIST_CURRENCY_CODE, LEADS_MODULE, leadsListPageConfig } from "./list-config";
import { buildLeadsFilterGroups } from "./list-filters";

/** Interim criterion field order (MEP-352); rows missing from metadata are skipped. */
export const leadsMergeDefinition = {
  criterionFields: ["First_Name", "Last_Name", "Email", "Phone", "Mobile", "Company"],
  matchingColumns: [
    "Full_Name",
    "Company",
    "Email",
    "Phone",
    "Mobile",
    "Created_Time",
    "Modified_Time",
    "Owner",
  ],
} as const;

export const leadsScreenDefinition: ModuleScreenDefinition = {
  apiName: LEADS_MODULE,
  tab: "Leads",
  singularLabel: "Lead",
  pluralLabel: "Leads",
  pageTitle: "Leads",
  navigation: { id: "leads", icon: Icons.target },
  search: { secondaryFields: ["Email", "Phone"] },
  list: leadsListPageConfig,
  listCurrencyCode: LEADS_LIST_CURRENCY_CODE,
  searchColumns: ["Full_Name", "Company", "Email", "Phone", "Lead_Source"],
  merge: leadsMergeDefinition,
  buildFilterGroups: buildLeadsFilterGroups,
  form: { rules: leadsFormRules, inventoryChrome: true },
  detail: {
    ...leadsDetailTexts(englishCrm),
    Screen: LeadRecordScreen,
    header: leadsRecordHeaderIdentity,
    businessCard: buildLeadsBusinessCardFields,
    sections: buildLeadsDetailSections,
    inlineEditable: isLeadInlineEditable,
    lastUpdate: formatLeadsLastUpdateLabel,
    lastUpdatePlacement: "tab-row",
    deleteTitle: "Delete Lead",
    deleteMessage: "Are you sure you want to delete this Lead?",
    loadingAttributes: { "data-lead-record-loading": true },
    statusRibbon: {
      field: "Lead_Status",
      readValue: readLeadStatusValue,
      component: LeadStatusRibbonSection,
    },
    relatedLists: [],
  },
};
