import type { FieldValue, RecordData } from "@crm/core/records";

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
  Events: ["Event_Title", "Subject"],
};

export function recordName(module: string, record: RecordData, fallback = record.id): string {
  for (const field of NAME_FIELDS[module] ?? ["Subject"]) {
    const value: FieldValue | undefined = record.fields[field];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return fallback;
}
