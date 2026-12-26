import type { FieldDataType, FieldDefinition, ModuleMetadata } from "@crm/core/records";
import { addressPartNames, MAX_ADDRESS_API_NAME } from "@crm/core/records";
import { isReservedFieldName } from "@crm/core/records/reserved-names";
import { foldCase } from "@crm/core/text";
import { english } from "@/i18n/catalogs";

export type FieldRow = {
  apiName: string;
  label: string;
  dataType: string;
  custom: boolean;
  /** Present when the row comes from the effective definition (editor mode). */
  id?: string;
  /** False when the field is hidden from the default layout. */
  placed?: boolean;
};

/** Totals the product adds up from the line items; settings name them formulas. */
const COMPUTED_TOTALS: ReadonlySet<string> = new Set(["Sub_Total", "Grand_Total"]);

export function typeLabel(
  field: Pick<FieldDefinition, "dataType" | "percent" | "radio" | "formula" | "rollup"> &
    Partial<Pick<FieldDefinition, "apiName" | "custom">>,
): string {
  if (field.formula || (!field.custom && COMPUTED_TOTALS.has(field.apiName ?? "")))
    return "Formula";
  if (field.rollup) return "Rollup Summary";
  if (field.radio) return "Radio";
  return field.percent ? "Percent" : (TYPE_LABELS[field.dataType] ?? field.dataType);
}

/** Letters without a Latin base form of their own; the others lose their accent below. */
const LATIN: Readonly<Record<string, string>> = { ı: "i", ß: "ss", ø: "o", æ: "ae", ł: "l" };

/** Letter-first API name derived from a display label, different from the names in use. */
export function apiNameFromLabel(
  label: string,
  taken: Iterable<string> = [],
  address = false,
): string {
  const latin = label
    .replace(/[ıßøæł]/g, (letter) => LATIN[letter] ?? letter)
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
  const words = latin.match(/[A-Za-z0-9]+/g) ?? [];
  const joined = words.map((w) => w[0]?.toUpperCase() + w.slice(1)).join("_");
  const name = /^[A-Za-z]/.test(joined) ? joined : joined ? `Custom_${joined}` : "Custom_Field";
  const used = new Set([...taken].map((value) => value.toLowerCase()));
  const candidate = (suffix: string) =>
    `${address ? name.slice(0, MAX_ADDRESS_API_NAME - suffix.length) : name}${suffix}`;
  const occupied = (name: string) => used.has(name.toLowerCase()) || isReservedFieldName(name);
  let free = candidate("");
  for (let n = 1; occupied(free) || (address && addressPartNames(free).some(occupied)); n++)
    free = candidate(String(n));
  return free;
}

/** Modules whose fields and layout can be edited: menu label to module API name. */
export const SETTINGS_MODULES = {
  Leads: "Leads",
  Contacts: "Contacts",
  Accounts: "Accounts",
  Deals: "Deals",
  Tasks: "Tasks",
  Meetings: "Events",
  Calls: "Calls",
  Products: "Products",
  Quotes: "Quotes",
  "Sales Orders": "Sales_Orders",
  "Purchase Orders": "Purchase_Orders",
  Invoices: "Invoices",
  Campaigns: "Campaigns",
  Cases: "Cases",
  Vendors: "Vendors",
  "Price Books": "Price_Books",
  Services: "Services__s",
  Appointments: "Appointments__s",
  "Partner Companies": "Partner_Companies",
  "Partner Contacts": "Partner_Contacts",
  "Deal Registrations": "Deal_Registrations",
  Projects: "Projects",
  Solutions: "Solutions",
} as const;
export type AllowedSettingsModule = (typeof SETTINGS_MODULES)[keyof typeof SETTINGS_MODULES];

export function isAllowedSettingsModule(name: string): name is AllowedSettingsModule {
  return (Object.values(SETTINGS_MODULES) as string[]).includes(name);
}

/** The module a settings menu entry opens; undefined when it has no editor. */
export function settingsModuleOf(label: string): AllowedSettingsModule | undefined {
  return (SETTINGS_MODULES as Record<string, AllowedSettingsModule>)[label];
}

/** The name of a listed module in the message catalog: its label, or its API name when they differ. */
export const listedApiName = (label: string): string =>
  label.includes(" ") ? (settingsModuleOf(label) ?? label) : label;

/** The menu label of a module, as used by the settings vocabulary. */
export function settingsModuleLabel(module: string): string {
  return Object.entries(SETTINGS_MODULES).find(([, name]) => name === module)?.[0] ?? module;
}

export const SIDEBAR_MODULES = [
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Tasks",
  "Meetings",
  "Calls",
  "Products",
  "Quotes",
  "Sales Orders",
  "Purchase Orders",
  "Invoices",
  "Campaigns",
  "Vendors",
  "Price Books",
  "Services",
  "Appointments",
  "Partner Companies",
  "Partner Contacts",
  "Deal Registrations",
  "Projects",
  "Cases",
  "Solutions",
];

/** The pages of one module's configuration; the path below `/settings/modules/<module>`. */
export type ModulePage =
  | "layouts"
  | "layout-rules"
  | "validation-rules"
  | "fields"
  | "locking-configuration"
  | "map-dependency"
  | "preferences"
  | "custom-link"
  | "buttons"
  /** These two only for a team module. */
  | "profiles"
  | "users";

/** A tab without a page is one the reference has and this CRM does not. */
export const MODULE_TABS: readonly { name: string; page?: ModulePage }[] = [
  { name: "Layouts", page: "layouts" },
  { name: "Layout Rules", page: "layout-rules" },
  { name: "Validation Rules", page: "validation-rules" },
  { name: "Fields", page: "fields" },
  { name: "Record Locking Configuration", page: "locking-configuration" },
  { name: "Map Dependency Fields", page: "map-dependency" },
  { name: "Links", page: "custom-link" },
  { name: "Buttons", page: "buttons" },
  { name: "Summary" },
];

/** The pages a team module has besides; their names are messages of `teamModules`. */
export const TEAM_MODULE_TABS = ["profiles", "users"] as const satisfies readonly ModulePage[];

/** Modules without the lock field; their records cannot be locked. */
const NEVER_LOCKED: ReadonlySet<string> = new Set(["Events", "Calls", "Campaigns"]);

/** Whether the configuration of this module has this page. */
export const hasModulePage = (module: string, page: ModulePage): boolean =>
  page !== "locking-configuration" || !NEVER_LOCKED.has(module);

/** Modules with a page of preferences of their own. */
export const PREFERENCE_MODULES: readonly string[] = ["Services__s", "Appointments__s"];

export const TYPE_LABELS: Record<FieldDataType, string> = {
  multireminder: "Reminder",
  ALARM: "Alarm",
  RRULE: "Recurrence",
  autonumber: "Auto Number",
  text: "Single Line",
  address: "Address",
  textarea: "Multi Line",
  email: "Email",
  phone: "Phone",
  website: "URL",
  picklist: "Pick List",
  integer: "Number",
  currency: "Currency",
  boolean: "Checkbox",
  date: "Date",
  datetime: "Date/Time",
  double: "Decimal",
  bigint: "Big Integer",
  lookup: "Lookup",
  ownerlookup: "Owner Lookup",
  profileimage: "Image",
  multi_module_lookup: "Multi-module Lookup",
  subform: "Subform",
  multiselectpicklist: "Multi-select Pick List",
  multiselectlookup: "Multi-Select Lookup",
  imageupload: "Image Upload",
  fileupload: "File Upload",
};

export function fieldRowsFromMetadata(meta: ModuleMetadata): FieldRow[] {
  return meta.fields
    .filter((field) => !field.addressPart)
    .map((f) => ({
      apiName: f.apiName,
      label: f.label,
      dataType: typeLabel(f),
      custom: f.custom ?? false,
    }))
    .sort((a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" }));
}

export function filterFieldRows(rows: readonly FieldRow[], query: string): FieldRow[] {
  const q = foldCase(query.trim());
  return rows.filter(
    (r) => !q || foldCase(r.label).includes(q) || foldCase(r.dataType).includes(q),
  );
}

/** Present the composite address once; its stored scalar fields keep their API identities. */
export function groupAddressRows(rows: readonly FieldRow[], module: string): FieldRow[] {
  if (module !== "Leads") return [...rows];
  const addressFields = new Set([
    "Street",
    "City",
    "State",
    "Country",
    "Zip_Code",
    "Latitude",
    "Longitude",
    "Address",
    "Coordinates",
    "Flat_House_No_Building_Apartment_Name",
    "Address_Latitude",
    "Address_Longitude",
  ]);
  const hasAddress = rows.some((row) => !row.custom && addressFields.has(row.apiName));
  if (!hasAddress)
    return rows.filter((row) => row.custom || !LEAD_LIST_HIDDEN_FIELDS.has(row.apiName));
  return [
    ...rows.filter(
      (row) =>
        row.custom ||
        (!addressFields.has(row.apiName) && !LEAD_LIST_HIDDEN_FIELDS.has(row.apiName)),
    ),
    {
      apiName: "Address",
      label: english.metadata.fields.Address,
      dataType: english.metadata.fields.Address,
      custom: false,
    },
  ];
}

const LEAD_LIST_HIDDEN_FIELDS = new Set([
  "Full_Name",
  "Created_Time",
  "Modified_Time",
  "id",
  "Last_Activity_Time",
  "Converted_Date_Time",
  "Lead_Conversion_Time",
  "Unsubscribed_Mode",
  "Unsubscribed_Time",
  "Change_Log_Time__s",
  "Converted__s",
  "Locked__s",
  "Last_Enriched_Time__s",
  "Enrich_Status__s",
  "nearby_distance__s",
  "Lead_Status_Modified_Time",
  "Tag",
  "Salutation",
]);

/** Explicit Turkish field-list order established by the captured settings inventory. */
export const LEAD_FIELD_LIST_ORDER = [
  "First_Name",
  "Address",
  "Description",
  "Connected_To__s",
  "Connected_To",
  "Mobile",
  "Rating",
  "Converted_Deal",
  "Converted_Account",
  "Converted_Contact",
  "Modified_By",
  "Email",
  "Email_Opt_Out",
  "Fax",
  "Lead_Status",
  "Owner",
  "Lead_Source",
  "Record_Image",
  "Lead_Image",
  "Created_By",
  "Industry",
  "Skype_ID",
  "Last_Name",
  "Phone",
  "Twitter",
  "Website",
  "Annual_Revenue",
  "No_of_Employees",
  "Designation",
  "Secondary_Email",
  "Company",
];
