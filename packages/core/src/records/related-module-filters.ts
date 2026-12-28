import { errorText, ValidationError } from "../errors";
import type { FieldValue, RelatedFilterModule, RelatedModuleFilter } from "./contract";
import { isMadeModule } from "./made-modules";

export const MAX_RELATED_MODULE_FILTERS = 3;
export const MAX_RELATED_MODULE_CRITERIA = 5;

/** Fields of the child record that name its parent; a meeting also names the people invited. */
export interface RelatedFilterRelation {
  /** Record module of the child. */
  module: string;
  /** Lookup fields of the child. The parent is whichever module the stored reference names. */
  links: readonly string[];
  /** The child joins two records, so both must be readable for it to count. */
  joins?: true;
  /** Kept outside the record store and answered by `OutsideRecordFilters`; no record module. */
  outside?: true;
}

const PARTNER_LINKS = ["Partner_Company", "Partner_Contact"] as const;
const ACTIVITY_LINKS = ["Who_Id", "What_Id"] as const;

/** The one definition of every relation a list can be filtered by, keyed by its wire name. */
export const relatedFilterRelations: Readonly<Record<RelatedFilterModule, RelatedFilterRelation>> =
  {
    Calls: { module: "Calls", links: ACTIVITY_LINKS },
    Meetings: { module: "Events", links: ACTIVITY_LINKS },
    Tasks: { module: "Tasks", links: ACTIVITY_LINKS },
    Emails: { module: "Emails", links: [], outside: true },
    Appointments: { module: "Appointments__s", links: ["Appointment_For", "Service_Name"] },
    Notes: { module: "Notes", links: ["Parent_Id"] },
    Invited_Meetings: { module: "Events", links: ["Participants"] },
    Cases: { module: "Cases", links: ["Account_Name", "Related_To", "Deal_Name"] },
    Contacts: { module: "Contacts", links: ["Account_Name", "Vendor_Name"] },
    Contact_Roles: { module: "Contact_Roles", links: ["Deal", "Contact"], joins: true },
    Deals: {
      module: "Deals",
      links: ["Account_Name", "Contact_Name", "Campaign_Source", ...PARTNER_LINKS],
    },
    Invoices: {
      module: "Invoices",
      links: ["Account_Name", "Contact_Name", "Deal_Name__s", "Sales_Order"],
    },
    Sales_Orders: {
      module: "Sales_Orders",
      links: ["Account_Name", "Contact_Name", "Deal_Name", "Quote_Name"],
    },
    Purchase_Orders: { module: "Purchase_Orders", links: ["Contact_Name", "Vendor_Name"] },
    Projects: { module: "Projects", links: ["Account_Name", "Deal_Name"] },
    Products: { module: "Products", links: ["Vendor_Name"] },
    Quotes: { module: "Quotes", links: ["Account_Name", "Contact_Name", "Deal_Name"] },
    Member_Accounts: { module: "Accounts", links: ["Parent_Account"] },
    Partner_Contacts: { module: "Partner_Contacts", links: ["Partner_Company"] },
    Partner_Accounts: { module: "Accounts", links: PARTNER_LINKS },
    Partner_Leads: { module: "Leads", links: PARTNER_LINKS },
    Deal_Registrations: { module: "Deal_Registrations", links: PARTNER_LINKS },
    Reporting_Contacts: { module: "Contacts", links: ["Reporting_To"] },
    Child_Campaigns: { module: "Campaigns", links: ["Parent_Campaign"] },
    Converted_Leads: {
      module: "Leads",
      links: ["Converted_Account", "Converted_Contact", "Converted_Deal"],
    },
  };

/** One row of "Filter By Related Modules"; without a relation the record model has no such link. */
export interface RelatedFilterRow {
  label: string;
  relation?: RelatedFilterModule;
}
const row = (label: string, relation?: RelatedFilterModule): RelatedFilterRow =>
  relation ? { label, relation } : { label };
const CALLS = row("Calls", "Calls");
const EMAILS = row("Emails", "Emails");
/** For records that no e-mail can be linked to; see `EMAIL_FILTER_MODULES`. */
const NO_EMAILS = row("Emails");
const MEETINGS = row("Meetings", "Meetings");
const APPOINTMENTS = row("Appointments", "Appointments");
const NOTES = row("Notes", "Notes");
const TASKS = row("Tasks", "Tasks");
const RECORD_ROWS = [CALLS, NO_EMAILS, MEETINGS, NOTES, TASKS];
const MAILED_ROWS = [CALLS, EMAILS, MEETINGS, NOTES, TASKS];
const connected = (label: string) => row(`${label} (Connected Records)`);

/**
 * The rows each module's list offers, in the order of the reference CRM. Quotes and Invoices were
 * not observed there; they offer what their records can hold.
 */
export const relatedFilterRows: Readonly<Record<string, readonly RelatedFilterRow[]>> = {
  Accounts: [
    row("Account Product Relation (Products)"),
    row("Accounts (Member Accounts)", "Member_Accounts"),
    APPOINTMENTS,
    row("Cases", "Cases"),
    row("Contacts", "Contacts"),
    row("Deals", "Deals"),
    EMAILS,
    row("Invoices", "Invoices"),
    row("Leads (Converted Leads)", "Converted_Leads"),
    row("Projects", "Projects"),
    row("Quotes", "Quotes"),
    row("Sales Orders", "Sales_Orders"),
  ],
  Appointments__s: [NOTES],
  Calls: [NOTES],
  Campaigns: [
    CALLS,
    row("Campaigns (Child Campaigns)", "Child_Campaigns"),
    row("Deals", "Deals"),
    MEETINGS,
    NOTES,
    TASKS,
  ],
  Cases: RECORD_ROWS,
  Contacts: [
    APPOINTMENTS,
    CALLS,
    row("Cases", "Cases"),
    row("Contact Product Relation (Products)"),
    row("Contacts (Reporting Contacts)", "Reporting_Contacts"),
    row("Deal Contact Role (Contact Roles)", "Contact_Roles"),
    row("Deals", "Deals"),
    EMAILS,
    row("Invitees (Invited Meetings)", "Invited_Meetings"),
    row("Invoices", "Invoices"),
    row("Leads (Connected Records)"),
    row("Leads (Converted Leads)", "Converted_Leads"),
    MEETINGS,
    NOTES,
    row("Purchase Orders", "Purchase_Orders"),
    row("Quotes", "Quotes"),
    row("Sales Orders", "Sales_Orders"),
    TASKS,
  ],
  Deals: [
    CALLS,
    row("Cases", "Cases"),
    row("Deal Contact Role (Contact Roles)", "Contact_Roles"),
    row("Deal Product Relation (Products)"),
    EMAILS,
    row("Invoices", "Invoices"),
    row("Leads (Converted Leads)", "Converted_Leads"),
    MEETINGS,
    NOTES,
    row("Projects", "Projects"),
    row("Quotes", "Quotes"),
    row("Sales Orders", "Sales_Orders"),
    TASKS,
  ],
  Events: [row("Invitees (Invited Event)"), NOTES],
  Invoices: MAILED_ROWS,
  Leads: [
    connected("Accounts"),
    APPOINTMENTS,
    CALLS,
    connected("Campaigns"),
    connected("Cases"),
    connected("Contacts"),
    connected("Deals"),
    EMAILS,
    row("Invitees (Invited Meetings)", "Invited_Meetings"),
    connected("Invoices"),
    row("Lead Product Relation (Products)"),
    MEETINGS,
    NOTES,
    connected("Products"),
    connected("Purchase Orders"),
    connected("Quotes"),
    connected("Sales Orders"),
    connected("Solutions"),
    TASKS,
    connected("Vendors"),
  ],
  Partner_Companies: [
    row("Accounts", "Partner_Accounts"),
    CALLS,
    row("Deal Registrations", "Deal_Registrations"),
    row("Deals", "Deals"),
    row("Leads", "Partner_Leads"),
    MEETINGS,
    NOTES,
    row("Partner Contacts", "Partner_Contacts"),
    TASKS,
  ],
  Partner_Contacts: [
    row("Accounts", "Partner_Accounts"),
    row("Deal Registrations", "Deal_Registrations"),
    row("Deals", "Deals"),
    row("Leads", "Partner_Leads"),
    NOTES,
  ],
  Deal_Registrations: [NOTES],
  // Its products are linked to a price book instead of naming it.
  Price_Books: [NOTES, row("Products")],
  Products: RECORD_ROWS,
  Purchase_Orders: RECORD_ROWS,
  Projects: [CALLS, MEETINGS, NOTES, TASKS],
  Quotes: MAILED_ROWS,
  Sales_Orders: [CALLS, NO_EMAILS, row("Invoices", "Invoices"), MEETINGS, NOTES, TASKS],
  Services__s: [APPOINTMENTS, NOTES],
  Solutions: [NOTES],
  Tasks: [NOTES],
  Vendors: [
    APPOINTMENTS,
    CALLS,
    row("Contacts", "Contacts"),
    NO_EMAILS,
    MEETINGS,
    NOTES,
    row("Products", "Products"),
    row("Purchase Orders", "Purchase_Orders"),
    TASKS,
  ],
};

/** A made module holds what every record can hold. */
export const relatedFilterRowsOf = (module: string): readonly RelatedFilterRow[] =>
  (Object.hasOwn(relatedFilterRows, module)
    ? relatedFilterRows[module]
    : isMadeModule(module) && RECORD_ROWS) || [];

/** The records of `parentModule` that one link field of a child names. */
export function relatedParentIds(parentModule: string, value: FieldValue | undefined): string[] {
  if (Array.isArray(value)) {
    const rows = value as unknown as readonly ({ type?: unknown; id?: unknown } | null)[];
    return rows.flatMap((entry) =>
      typeof entry?.id === "string" &&
      ((entry.type === "contact" && parentModule === "Contacts") ||
        (entry.type === "lead" && parentModule === "Leads"))
        ? [entry.id]
        : [],
    );
  }
  if (!value || typeof value !== "object") return [];
  const ref = value as { module?: unknown; id?: unknown };
  return ref.module === parentModule && typeof ref.id === "string" ? [ref.id] : [];
}

export function validateRelatedModules(
  value: unknown,
): asserts value is readonly RelatedModuleFilter[] {
  const fail = (
    message = errorText("validRelatedConditions", "Choose valid related-module conditions."),
  ): never => {
    throw new ValidationError({ relatedModules: [message] });
  };
  if (!Array.isArray(value)) fail();
  const rows = value as unknown[];
  if (rows.length > MAX_RELATED_MODULE_FILTERS)
    fail(errorText("relatedConditionLimit", "Send at most 3 related-module conditions."));
  for (const item of rows) {
    if (!item || typeof item !== "object" || Array.isArray(item)) fail();
    const entry = item as Record<string, unknown>;
    if (Object.keys(entry).some((key) => !["module", "presence", "criteria"].includes(key))) fail();
    if (typeof entry.module !== "string" || !Object.hasOwn(relatedFilterRelations, entry.module))
      fail();
    if (entry.presence !== "with" && entry.presence !== "without") fail();
    if (!Array.isArray(entry.criteria)) fail();
    const criteria = entry.criteria as unknown[];
    if (criteria.length > MAX_RELATED_MODULE_CRITERIA)
      fail(
        errorText("relatedCriteriaLimit", "Send at most 5 criteria per related-module condition."),
      );
    for (const item of criteria) {
      if (!item || typeof item !== "object" || !("field" in item) || "group" in item) fail();
    }
  }
}
