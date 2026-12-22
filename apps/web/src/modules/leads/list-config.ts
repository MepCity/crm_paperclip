import type { ModuleApiName } from "@crm/core/records";
import type { ModuleListScreenConfig } from "@/components/records/list/module-list-screen";
import {
  moduleCreatePath,
  moduleDraftsPath,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordPath,
  moduleTagsPath,
} from "@/lib/crm-paths";
import { englishCrm } from "./crm-i18n";
import { leadsFilterGroups } from "./list-filters";

export const LEADS_MODULE: ModuleApiName = "Leads";

/** ISO 4217 code for currency filter rows; list cells use the same interim default. */
export const LEADS_LIST_CURRENCY_CODE = "TRY";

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

export const leadsListPageConfig: ModuleListScreenConfig = {
  module: LEADS_MODULE,
  activityRibbon: true,
  linkField: "Full_Name",
  // The reference names the record title field "Lead Name" in Sort By.
  linkFieldLabel: "Lead Name",
  pluralLabel: "Leads",
  singularLabel: "Lead",
  createLabel: "Create Lead",
  filterTitle: "Filter Leads by",
  filterGroups: leadsFilterGroups,
  sortFieldLabels: LEADS_SORT_FIELD_LABELS,
  /**
   * Actions menu rows in the order the reference list screen shows them; rows of later modules
   * stay inert, and the rows Module 1 delivered without a handler keep that boundary.
   */
  toolbarActions: [
    { id: "mass-transfer", label: englishCrm("records.chrome.massTransfer") },
    { id: "mass-delete", label: englishCrm("records.actions.massDelete") },
    { id: "mass-update", label: englishCrm("records.actions.massUpdate") },
    { id: "mass-convert", label: englishCrm("records.chrome.massConvert") },
    { id: "tags", label: englishCrm("records.actions.manageTags") },
    {
      id: "assignment-rules",
      label: englishCrm("records.chrome.assignmentRules"),
      laterModule: "M12",
    },
    { id: "drafts", label: englishCrm("records.chrome.drafts") },
    { id: "mass-email", label: englishCrm("records.chrome.massEmail"), laterModule: "M10" },
    { id: "approve", label: englishCrm("records.chrome.approveLeads") },
    { id: "deduplicate", label: englishCrm("records.chrome.deduplicateLeads") },
    { id: "campaigns", label: englishCrm("records.chrome.addCampaigns") },
    { id: "client-script", label: englishCrm("records.chrome.clientScript"), laterModule: "M11" },
    { id: "export", label: englishCrm("records.transfer.exportItem.Leads") },
    { id: "sheet", label: englishCrm("records.chrome.sheetView"), laterModule: "P3" },
    {
      id: "print",
      label: englishCrm("records.chrome.printView"),
      submenuIndicator: true,
      submenu: [
        {
          id: "print-default",
          label: englishCrm("records.chrome.printDefault"),
          laterModule: "M6",
        },
        {
          id: "print-canvas",
          label: englishCrm("records.chrome.printCanvas"),
          laterModule: "M6",
          accent: true,
        },
      ],
    },
  ],
  paths: {
    defaultList: moduleListDefaultPath,
    customList: moduleListCustomPath,
    record: moduleRecordPath,
    create: moduleCreatePath,
    tags: moduleTagsPath,
    drafts: moduleDraftsPath,
  },
};
