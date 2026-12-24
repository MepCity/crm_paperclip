import { errorText, ValidationError } from "../../../errors";
import type { FieldValue } from "../../contract";
import {
  DEAL_REGISTRATIONS,
  linkedId,
  PARTNER_COMPANIES,
  PARTNER_CONTACT_FIELD,
  PARTNER_CONTACTS,
  PARTNER_FIELD,
  REGISTRATION_STATUSES,
} from "../../partners";
import type { FixtureHookContext, FixtureModuleHooks } from "../hooks";

type Rules = NonNullable<FixtureModuleHooks["applyRules"]>;

const companyOf = (ctx: FixtureHookContext, contactId: string): string | null =>
  linkedId(
    ctx.moduleStore(PARTNER_CONTACTS).records.get(contactId)?.fields[PARTNER_FIELD],
    PARTNER_COMPANIES,
  );

const stranger = (field: string) =>
  new ValidationError({
    [field]: [
      errorText(
        "partnerContactCompany",
        "This partner contact does not belong to the partner company.",
      ),
    ],
  });

/** A record names a partner contact of the partner company it names, or gets that company. */
export const partnerLinkRules: Rules = (fields, input, _previous, ctx) => {
  if (!Object.hasOwn(input, PARTNER_FIELD) && !Object.hasOwn(input, PARTNER_CONTACT_FIELD)) return;
  const contact = linkedId(fields[PARTNER_CONTACT_FIELD], PARTNER_CONTACTS);
  if (!contact) return;
  const company = companyOf(ctx, contact);
  const named = linkedId(fields[PARTNER_FIELD], PARTNER_COMPANIES);
  if (named && company !== named) {
    // The company alone changed: its former contact goes with it.
    if (!Object.hasOwn(input, PARTNER_CONTACT_FIELD) || input[PARTNER_CONTACT_FIELD] === null) {
      fields[PARTNER_CONTACT_FIELD] = null;
      return;
    }
    throw stranger(PARTNER_CONTACT_FIELD);
  }
  if (!named && company) fields[PARTNER_FIELD] = { module: PARTNER_COMPANIES, id: company };
};

export const chained =
  (...rules: (Rules | undefined)[]): Rules =>
  (...args) => {
    for (const rule of rules) rule?.(...args);
  };

export const companiesHooks: FixtureModuleHooks = {
  applyRules(fields, input, previous, ctx) {
    fields.Exclusive_Partner = fields.Exclusive_Partner === true;
    const primary = linkedId(fields.Primary_Contact, PARTNER_CONTACTS);
    if (!primary || !Object.hasOwn(input, "Primary_Contact")) return;
    // A new company has no contacts yet.
    if (!previous || companyOf(ctx, primary) !== fields.id) throw stranger("Primary_Contact");
  },
};

export const registrationsHooks: FixtureModuleHooks = {
  applyRules(fields, input, previous, ctx) {
    partnerLinkRules(fields, input, previous, ctx);
    fields.Status = previous?.Status ?? REGISTRATION_STATUSES[0];
    // What was decided about stays what it was decided about.
    const changed = Object.keys(input).filter(
      (name) =>
        !["Owner", "Tag"].includes(name) &&
        JSON.stringify(input[name] ?? null) !== JSON.stringify(previous?.[name] ?? null),
    );
    if (previous && previous.Status !== REGISTRATION_STATUSES[0] && changed[0])
      throw new ValidationError({
        [changed[0]]: [
          errorText("registrationDecided", "A decided deal registration can no longer change."),
        ],
      });
  },
};

export const contactName = (fields: Readonly<Record<string, FieldValue>>): string =>
  [fields.First_Name, fields.Last_Name]
    .filter((part): part is string => typeof part === "string" && part.trim() !== "")
    .join(" ");
