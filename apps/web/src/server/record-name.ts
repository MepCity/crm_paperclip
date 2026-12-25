import type { FieldValue, RecordData } from "@crm/core/records";
import { isMadeModule, MADE_NAME_FIELD } from "@crm/core/records/made-modules";

/** Field that names a record of each module, as its list links it. */
const NAME_FIELDS: Readonly<Record<string, readonly string[]>> = {
  Leads: ["Full_Name", "Last_Name"],
  Contacts: ["Full_Name", "Last_Name"],
  Accounts: ["Account_Name"],
  Deals: ["Deal_Name"],
  Campaigns: ["Campaign_Name"],
  Solutions: ["Solution_Title"],
  Products: ["Product_Name"],
  Vendors: ["Vendor_Name"],
  Price_Books: ["Price_Book_Name"],
  Services__s: ["Service_Name"],
  Appointments__s: ["Appointment_Name"],
  Partner_Companies: ["Partner_Company_Name"],
  Partner_Contacts: ["Full_Name", "Last_Name"],
  Deal_Registrations: ["Registration_Name"],
  Projects: ["Project_Name"],
  Project_Milestones: ["Milestone_Name"],
  Project_Templates: ["Template_Name"],
  Events: ["Event_Title", "Subject"],
};

export const nameFields = (module: string): readonly string[] =>
  NAME_FIELDS[module] ?? [isMadeModule(module) ? MADE_NAME_FIELD : "Subject"];

/** The field in which people type the name of a record. */
export const typedNameField = (module: string): string | undefined => nameFields(module).at(-1);

export function recordName(module: string, record: RecordData, fallback = record.id): string {
  for (const field of nameFields(module)) {
    const value: FieldValue | undefined = record.fields[field];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return fallback;
}
