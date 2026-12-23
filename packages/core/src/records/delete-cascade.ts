import { ATTACHMENT_PARENT_MODULES } from "../attachments/modules";
import { activityParentModules, activityRules } from "./activities";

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
  "Tasks",
  "Events",
  "Calls",
  "Products",
] as const;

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
  Products: ["Solutions", "Cases"].map((module) => ({ module, fields: ["Product_Name"] })),
};
/** Campaigns and products own the activities about them, though their lists do not filter by them. */
const ownsActivities = (module: string) =>
  activityParentModules.has(module) || module === "Campaigns" || module === "Products";

/** Rows that belong to one record and have neither a page nor an access rule of their own. */
export const DEPENDENT_MODULES: ReadonlySet<string> = new Set([
  "Notes",
  "Attachments",
  "Campaign_Members",
  "Contact_Roles",
  "DealHistory",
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
    ...(OWNED_RECORDS[module] ?? []),
    ...((notesParentModules as readonly string[]).includes(module)
      ? [{ module: "Notes", fields: ["Parent_Id"] }]
      : []),
    ...(module === "Notes" || ATTACHMENT_PARENT_MODULES.includes(module)
      ? [{ module: "Attachments", fields: ["Parent_Id"] }]
      : []),
    ...(memberField ? [{ module: "Campaign_Members", fields: [memberField] }] : []),
    ...(roleField ? [{ module: "Contact_Roles", fields: [roleField] }] : []),
    ...(module === "Deals" ? [{ module: "DealHistory", fields: ["Potential_Name"] }] : []),
  ];
}

/** "Activities" stands for tasks, meetings and calls; the stage history of a deal goes unnamed. */
export function cascadeName(module: string): string | null {
  if (module === "DealHistory") return null;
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
  const takesFiles = (name: string) => name !== "Notes" && ATTACHMENT_PARENT_MODULES.includes(name);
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
