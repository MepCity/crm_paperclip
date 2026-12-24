import { ValidationError } from "../../../errors";
import type { FieldValue, RecordData } from "../../contract";
import type { FixtureHookContext, FixtureModuleHooks } from "../hooks";
import { contactRoleNames } from "./picklists";

const MODULE = "Contact_Roles";

function referenceId(value: FieldValue | undefined): string | null {
  return typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string"
    ? value.id
    : null;
}

export const contactRolesHooks: FixtureModuleHooks = {
  applyRules(fields, _input, previous, ctx) {
    const deal = referenceId(fields.Deal);
    const contact = referenceId(fields.Contact);
    if (previous) {
      // interim rule: the parent pair is fixed once the row exists.
      if (deal !== referenceId(previous.Deal))
        throw new ValidationError({ Deal: ["The deal cannot be changed."] });
      if (contact !== referenceId(previous.Contact))
        throw new ValidationError({ Contact: ["The contact cannot be changed."] });
    } else {
      if (!deal || !ctx.moduleStore("Deals").records.has(deal))
        throw new ValidationError({ Deal: ["Choose an existing deal."] });
      if (!contact || !ctx.moduleStore("Contacts").records.has(contact))
        throw new ValidationError({ Contact: ["Choose an existing contact."] });
      for (const row of ctx.moduleStore(MODULE).records.values())
        if (referenceId(row.fields.Deal) === deal && referenceId(row.fields.Contact) === contact)
          throw new ValidationError({
            Contact: ["This contact already has a role on the deal."],
          });
    }
    const role = fields.Contact_Role;
    if (role !== null && role !== undefined && role !== "-None-") {
      if (!(contactRoleNames as readonly string[]).includes(String(role)))
        throw new ValidationError({ Contact_Role: ["Choose a value from the list."] });
    } else fields.Contact_Role = null;
  },
};

/** The roles of the duplicates go to the master; a contact is on a deal only once. */
export function transferContactRolesToMaster(
  side: "Contact" | "Deal",
  duplicateIds: readonly string[],
  masterId: string,
  ctx: FixtureHookContext,
): void {
  const other = side === "Contact" ? "Deal" : "Contact";
  const store = ctx.moduleStore(MODULE);
  const rows = [...store.records.values()];
  const kept = new Set(
    rows
      .filter((row) => referenceId(row.fields[side]) === masterId)
      .map((row) => referenceId(row.fields[other])),
  );
  for (const row of rows) {
    const from = referenceId(row.fields[side]);
    if (!from || !duplicateIds.includes(from)) continue;
    const partner = referenceId(row.fields[other]);
    if (kept.has(partner)) {
      store.records.delete(row.id);
      continue;
    }
    kept.add(partner);
    const moved: RecordData = {
      id: row.id,
      fields: { ...row.fields, [side]: { module: `${side}s`, id: masterId } },
    };
    store.records.set(row.id, moved);
  }
}
