import { isAppError, ValidationError } from "@crm/core/errors";
import type { FieldValue, ModuleApiName, ModuleMetadata, RecordData } from "@crm/core/records";
import { z } from "zod";
import { operations } from "@/lib/api/wire/operations";
import { dealStart } from "@/lib/records/deal-start";
import { type LeadMatch, readLeadMatches } from "@/modules/leads/lead-match-rules";
import { recordName } from "@/server/record-name";
import { defineTool, type ToolContext } from "../tool";
import { readModule } from "./modules";
import { valuesInput, wireRecord } from "./value-formats";
import { HIDDEN_FIELD, hiddenFields, idInput, runOperation, seenErrors } from "./writing";

const LEADS = "Leads";
const NO_ROLE = "-None-";
const text = (value: FieldValue | undefined) => (typeof value === "string" ? value.trim() : "");

const convertedTo = ({ fields }: RecordData) =>
  Object.fromEntries(
    (["Account", "Contact", "Deal"] as const).flatMap((name) => {
      const value = fields[`Converted_${name}`];
      return value ? [[name.toLowerCase(), value]] : [];
    }),
  );

export const getLeadConversionOptions = defineTool({
  name: "getLeadConversionOptions",
  title: "Prepare a lead conversion",
  description:
    "What a lead can be converted into: existing accounts and contacts with the same company, e-mail address or name, the stages and required fields of a deal, and the roles of a contact. For a converted lead it tells what it became.",
  access: "read",
  input: z.strictObject({ id: idInput.describe("Id of the lead.") }),
  module: () => LEADS,
  async run(tools, { id }) {
    await readModule(tools, LEADS);
    const lead = await tools.records.get(LEADS, id);
    const named = { id, name: recordName(LEADS, lead), company: text(lead.fields.Company) };
    if (lead.fields.Converted__s === true)
      return { lead: named, converted: true, became: convertedTo(lead) };
    const [deals, roles, matches] = await Promise.all([
      seen(tools, "Deals"),
      seen(tools, "Contact_Roles"),
      readLeadMatches(tools.records, lead),
    ]);
    const { pipelines, stages, stage } = dealStart(deals, { pipeline: null, stage: null });
    const shown = ({ reference, detail, account }: LeadMatch) => ({
      ...{ id: reference.id, name: reference.name },
      ...(detail ? { detail } : {}),
      ...(account ? { account } : {}),
    });
    return {
      lead: named,
      converted: false,
      accounts: matches.accounts.map(shown),
      contacts: matches.contacts.map(shown),
      ...(matches.contactByEmail
        ? { note: "A contact has the e-mail address of this lead: convert into that contact." }
        : {}),
      ...(deals
        ? {
            deal: {
              // Not what the conversion fills in itself.
              required: deals.fields
                .filter(({ required, readOnly }) => required && !readOnly)
                .filter(
                  ({ apiName }) =>
                    !["Stage", "Account_Name", ...(named.company ? ["Deal_Name"] : [])].includes(
                      apiName,
                    ),
                )
                .map(({ apiName }) => apiName),
              ...(pipelines.length > 1 ? { pipelines: pipelines.map(({ id }) => id) } : {}),
              ...{ stages: stages.map(({ storedValue }) => storedValue), first_stage: stage },
            },
          }
        : {}),
      contact_roles: (
        roles?.fields.find(({ apiName }) => apiName === "Contact_Role")?.picklist ?? []
      ).flatMap(({ storedValue }) => (storedValue === NO_ROLE ? [] : [storedValue])),
    };
  },
});

/** A module, or undefined when it is closed to the person. */
const seen = (tools: ToolContext, module: ModuleApiName): Promise<ModuleMetadata | undefined> =>
  readModule(tools, module).catch(() => undefined);

const targetInput = z.strictObject({
  id: idInput.optional().describe("An existing record; without it a new one is made."),
  values: valuesInput.optional().describe("Field values on top of those of the lead."),
});

export const convertLead = defineTool({
  name: "convertLead",
  title: "Convert a lead",
  description:
    "Turns a lead into a contact, an account and, if you give one, a deal. Its values, notes, tasks and files come along. It cannot be undone: call getLeadConversionOptions first and ask the person whether to use the records it finds. A converted lead is refused with what it became. Values as in createRecords.",
  access: "execute",
  effect: { destructive: true, idempotent: true },
  input: z.strictObject({
    id: idInput.describe("Id of the lead."),
    contact: targetInput.default({}).describe("Without it: a new contact."),
    account: targetInput
      .nullable()
      .optional()
      .describe("Without it: a new account named after the company of the lead. null: none."),
    deal: valuesInput
      .optional()
      .describe(
        'Values of a new deal, for example {"Closing_Date": "2026-12-31", "Amount": 1250.5}. Its name is the company and its stage the first one unless you give others.',
      ),
    contact_role: z
      .string()
      .max(200)
      .optional()
      .describe("Role of the contact on the deal, from getLeadConversionOptions."),
  }),
  module: () => LEADS,
  async run(tools, { id, contact, account, deal, contact_role }) {
    await readModule(tools, LEADS);
    const lead = await tools.records.get(LEADS, id);
    if (lead.fields.Converted__s === true)
      throw new ValidationError(
        {},
        `This lead is converted already; nothing was changed. It became ${JSON.stringify(convertedTo(lead))}.`,
      );
    const company = text(lead.fields.Company);
    const target = async (module: ModuleApiName, given: z.output<typeof targetInput>) => {
      const values = wireRecord(await readModule(tools, module), given.values ?? {});
      if (!given.id) return { create: values };
      return { reuseId: given.id, ...(given.values ? { update: values } : {}) };
    };
    const accountGiven = account === undefined && company ? {} : account;
    const result = (await runOperation(tools, operations.convertLead, {
      params: { module: LEADS, recordId: id },
      body: {
        contact: await target("Contacts", contact),
        ...(accountGiven ? { account: await target("Accounts", accountGiven) } : {}),
        ...(deal ? { deal: { create: await dealValues(tools, deal, company) } } : {}),
        ...(deal && contact_role ? { contactRole: contact_role } : {}),
      },
    }).catch((error: unknown) => throwSeen(tools, error))) as {
      accountId: string | null;
      contactId: string | null;
      dealId: string | null;
    };
    return {
      converted: true,
      contact_id: result.contactId,
      account_id: result.accountId,
      deal_id: result.dealId,
    };
  },
});

/** The error of a conversion without the names of fields that are hidden from the person. */
async function throwSeen(tools: ToolContext, error: unknown): Promise<never> {
  if (!isAppError(error) || error.code !== "validation") throw error;
  const { fieldErrors, message, reason } = error as ValidationError;
  const modules = await Promise.all(
    ["Contacts", "Accounts", "Deals"].map((module) => seen(tools, module)),
  );
  const hidden = await Promise.all(
    modules.map((module) => (module ? hiddenFields(tools, module) : [])),
  );
  const visible = new Set(modules.flatMap((module) => module?.fields ?? []).map((f) => f.apiName));
  const { fields, concealed } = seenErrors(
    fieldErrors,
    // An error does not say its module, and a field can be hidden in one and shown in another.
    new Set(hidden.flatMap((names) => [...names]).filter((name) => !visible.has(name))),
  );
  throw new ValidationError(fields, concealed ? HIDDEN_FIELD : message, reason);
}

/** A deal starts where the page of the conversion lets it start. */
async function dealValues(
  tools: ToolContext,
  given: Readonly<Record<string, unknown>>,
  company: string,
) {
  const deals = await readModule(tools, "Deals");
  const start = dealStart(deals, { pipeline: text(given.Pipeline as FieldValue), stage: null });
  return {
    ...(company ? { Deal_Name: company } : {}),
    ...(Object.hasOwn(given, "Stage") ? {} : start.fields),
    ...wireRecord(deals, given),
  };
}
