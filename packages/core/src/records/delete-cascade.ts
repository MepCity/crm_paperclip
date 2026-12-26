import { isAttachmentParent } from "../attachments/modules";
import { activityRules, isActivityParent } from "./activities";
import { APPOINTMENTS } from "./booking";
import { isMadeModule } from "./made-modules";
import { DEAL_REGISTRATIONS, PARTNER_COMPANIES, PARTNER_CONTACTS, PARTNER_FIELD } from "./partners";
import { isPicklistHistoryModule } from "./picklist-history";
import { MILESTONES, PROJECT_TEMPLATES, PROJECTS, TIME_LOGS } from "./projects";

/** Modules whose reference metadata lists Notes as a related list. */
export const notesParentModules = [
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Campaigns",
  "Cases",
  "Solutions",
  "Quotes",
  "Sales_Orders",
  "Purchase_Orders",
  "Invoices",
  "Vendors",
  "Price_Books",
  "Services__s",
  "Appointments__s",
  "Partner_Companies",
  "Partner_Contacts",
  "Deal_Registrations",
  "Projects",
  "Tasks",
  "Events",
  "Calls",
  "Products",
] as const;

/** Whether a record of the module can have notes. */
export const isNoteParent = (module: string): boolean =>
  (notesParentModules as readonly string[]).includes(module) || isMadeModule(module);

/** The reference field of each module whose links to a campaign go with the record. */
export const CAMPAIGN_MEMBER_FIELDS: Readonly<Record<string, "Campaign" | "Lead" | "Contact">> = {
  Campaigns: "Campaign",
  Leads: "Lead",
  Contacts: "Contact",
};
export const CONTACT_ROLE_FIELDS: Readonly<Record<string, "Deal" | "Contact">> = {
  Deals: "Deal",
  Contacts: "Contact",
};

/** A related module whose records go with a record they name in one of `fields`. */
export interface CascadeRelation {
  module: string;
  fields: readonly string[];
}

/**
 * Related records of their own that are deleted with their parent, measured in the reference and
 * completed from its public list. Every other lookup only links two records: the contact of a deal
 * or the quote of an order can go without the deal or the order.
 */
const OWNED_RECORDS: Readonly<Record<string, readonly CascadeRelation[]>> = {
  Accounts: ["Contacts", "Deals", "Quotes", "Sales_Orders", "Invoices", "Cases"].map((module) => ({
    module,
    fields: ["Account_Name"],
  })),
  Deals: [{ module: "Cases", fields: ["Deal_Name"] }],
  Campaigns: [{ module: "Campaigns", fields: ["Parent_Campaign"] }],
  [PARTNER_COMPANIES]: [PARTNER_CONTACTS, DEAL_REGISTRATIONS].map((module) => ({
    module,
    fields: [PARTNER_FIELD],
  })),
  Products: ["Solutions", "Cases"].map((module) => ({ module, fields: ["Product_Name"] })),
};
/** Campaigns and products own the activities about them, though their lists do not filter by them. */
const ownsActivities = (module: string) =>
  isActivityParent(module) || module === "Campaigns" || module === "Products";

/** Whom an appointment can be for. */
const APPOINTMENT_PARENTS: ReadonlySet<string> = new Set([
  "Contacts",
  "Leads",
  "Accounts",
  "Vendors",
]);

/** Rows that belong to one record and have neither a page nor an access rule of their own. */
export const DEPENDENT_MODULES: ReadonlySet<string> = new Set([
  "Notes",
  "Attachments",
  "Campaign_Members",
  "Contact_Roles",
  "DealHistory",
  MILESTONES,
  TIME_LOGS,
  PROJECT_TEMPLATES,
]);

/** The direct related records that go with a record of `module`, in the order they are named. */
export function cascadeRelations(module: string): CascadeRelation[] {
  const memberField = CAMPAIGN_MEMBER_FIELDS[module];
  const roleField = CONTACT_ROLE_FIELDS[module];
  return [
    ...(ownsActivities(module)
      ? ["Tasks", "Events", "Calls"].map((name) => ({
          module: name,
          fields: ["Who_Id", "What_Id"],
        }))
      : []),
    ...(APPOINTMENT_PARENTS.has(module)
      ? [{ module: APPOINTMENTS, fields: ["Appointment_For"] }]
      : []),
    ...(OWNED_RECORDS[module] ?? []),
    ...(module === PROJECTS
      ? [MILESTONES, TIME_LOGS].map((name) => ({ module: name, fields: ["Project"] }))
      : []),
    ...(module === "Tasks" ? [{ module: TIME_LOGS, fields: ["Task"] }] : []),
    ...(isNoteParent(module) ? [{ module: "Notes", fields: ["Parent_Id"] }] : []),
    ...(isAttachmentParent(module) ? [{ module: "Attachments", fields: ["Parent_Id"] }] : []),
    ...(memberField ? [{ module: "Campaign_Members", fields: [memberField] }] : []),
    ...(roleField ? [{ module: "Contact_Roles", fields: [roleField] }] : []),
    ...(module === "Deals" ? [{ module: "DealHistory", fields: ["Potential_Name"] }] : []),
  ];
}

/** "Activities" stands for tasks, meetings, calls and appointments; the stage history of a deal and the time of a task go unnamed. */
export function cascadeName(module: string): string | null {
  if (isPicklistHistoryModule(module) || module === TIME_LOGS) return null;
  return Object.hasOwn(activityRules, module) ? "Activities" : module;
}

/**
 * The related records that can be deleted, and are restored, together with a record of `module`,
 * those of its related records included; the delete confirmation names them. Any other related
 * record stays and keeps its reference.
 */
export function deletedWith(module: string): string[] {
  const reached = new Set<string>();
  for (let level = [module]; level.length; ) {
    const next = level.flatMap((name) => cascadeRelations(name).map((relation) => relation.module));
    level = [...new Set(next)].filter((name) => !reached.has(name));
    for (const name of level) reached.add(name);
  }
  // Files hang on a note only where the record itself can have files; a call has none.
  const takesFiles = (name: string) => name !== "Notes" && isAttachmentParent(name);
  if (module !== "Notes" && ![module, ...reached].some(takesFiles)) reached.delete("Attachments");
  const names = new Set([...reached].flatMap((name) => cascadeName(name) ?? []));
  // The lists every record has come last, as in the confirmation of a record without the others.
  const last = ["Notes", "Attachments", "Campaign_Members", "Contact_Roles"];
  return [
    ...[...names].filter((name) => !last.includes(name)),
    ...last.filter((name) => names.has(name)),
  ];
}

/** Related records one delete may take along; a larger tree is refused before anything changes. */
export const CASCADE_LIMIT = 10_000;
