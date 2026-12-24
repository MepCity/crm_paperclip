import { z } from "zod";
import { ValidationError } from "../errors";
import { type FieldDefinition, isCalculated } from "../records/contract";
import { fixtureModules } from "../records/fixture/registry";
import { DEAL_REGISTRATIONS, PARTNER_COMPANIES, PARTNER_CONTACTS } from "../records/partners";
import type { PortalContactModule } from "../records/portal-select";

/**
 * ADR 0019a §3: the only modules and lookups a portal may expose. Adding a module or a
 * lookup here is an ADR change. `contactLookup` / `accountLookup` name the field the
 * portal query builder (Portals B) compares with the identity's Contact `C` / Account `A`.
 */
export const PORTAL_MODULE_RULES = {
  Contacts: {
    contactLookup: "id",
    accountLookup: null,
    actions: ["view", "edit"],
  },
  Accounts: {
    contactLookup: null,
    accountLookup: "id",
    actions: ["view"],
  },
  Deals: { contactLookup: "Contact_Name", accountLookup: "Account_Name", actions: ["view"] },
  Cases: {
    contactLookup: "Related_To",
    accountLookup: "Account_Name",
    actions: ["view", "create"],
  },
  Quotes: { contactLookup: "Contact_Name", accountLookup: "Account_Name", actions: ["view"] },
  Invoices: { contactLookup: "Contact_Name", accountLookup: "Account_Name", actions: ["view"] },
} as const satisfies Record<
  string,
  {
    contactLookup: string | null;
    accountLookup: string | null;
    actions: readonly ("view" | "create" | "edit")[];
  }
>;

export type PortalModule = keyof typeof PORTAL_MODULE_RULES;
export const PORTAL_MODULES = Object.keys(PORTAL_MODULE_RULES) as PortalModule[];

/** What a partner may do in each module (ADR 0047); whose records it sees is not a setting. */
export const PARTNER_PORTAL_RULES = {
  [DEAL_REGISTRATIONS]: ["view", "create", "edit"],
  Deals: ["view", "edit"],
  Leads: ["view", "edit"],
  Accounts: ["view", "edit"],
  [PARTNER_COMPANIES]: ["view", "edit"],
  [PARTNER_CONTACTS]: ["view", "edit"],
} as const satisfies Record<string, readonly ("view" | "create" | "edit")[]>;
export type PartnerPortalModule = keyof typeof PARTNER_PORTAL_RULES;
export const PARTNER_PORTAL_MODULES = Object.keys(PARTNER_PORTAL_RULES) as PartnerPortalModule[];
export const PARTNER_PORTAL_LIMIT = 5;

export type AnyPortalModule = PortalModule | PartnerPortalModule;
export const portalModulesOf = (audience: PortalContactModule): readonly AnyPortalModule[] =>
  audience === PARTNER_CONTACTS ? PARTNER_PORTAL_MODULES : PORTAL_MODULES;
export const portalActionsOf = (
  module: AnyPortalModule,
  audience: PortalContactModule,
): readonly ("view" | "create" | "edit")[] =>
  audience === PARTNER_CONTACTS
    ? PARTNER_PORTAL_RULES[module as PartnerPortalModule]
    : PORTAL_MODULE_RULES[module as PortalModule].actions;

/** What the organization thinks of a partner or found out about a deal stays inside. */
const PARTNER_HIDDEN: Readonly<Record<string, readonly string[]>> = {
  [PARTNER_COMPANIES]: ["Partner_Status"],
  [DEAL_REGISTRATIONS]: ["Review_Comment", "Registered_Account"],
};

/** Fields never exposed to a portal (ADR 0019a §4.1), whatever their data type. */
const NEVER_EXPOSED = new Set([
  "Owner",
  "Created_By",
  "Modified_By",
  "Tag",
  "Layout",
  "Record_Image",
  "Locked__s",
  "$state",
]);
const NEVER_EXPOSED_TYPES = new Set([
  "ownerlookup",
  "profileimage",
  // A portal has no proof for each of the linked records.
  "multiselectlookup",
  // Their files are opened through the CRM only.
  "imageupload",
  "fileupload",
  "multireminder",
  "ALARM",
  "RRULE",
]);

/** Keys the server sets on Case create; a client may never write them (ADR 0019a §4.3). */
const SERVER_SET: Partial<Record<AnyPortalModule, readonly string[]>> = {
  Cases: ["Related_To", "Account_Name"],
};

const fieldSchema = z.strictObject({
  apiName: z.string().min(1).max(100),
  mode: z.enum(["read", "edit"]),
});

const moduleSchema = z.strictObject({
  enabled: z.boolean(),
  scope: z.enum(["contact", "account"]).default("contact"),
  actions: z.strictObject({
    view: z.boolean(),
    create: z.boolean().optional(),
    edit: z.boolean().optional(),
  }),
  fields: z.array(fieldSchema).max(200).default([]),
});

const modulesSchema = <M extends string>(modules: readonly M[]) =>
  z
    .strictObject(
      Object.fromEntries(modules.map((m) => [m, moduleSchema.optional()])) as Record<
        M,
        z.ZodOptional<typeof moduleSchema>
      >,
    )
    .default({} as never);
/** `portal_user_types.modules` (ADR 0019a §4.1). Unknown module keys are rejected. */
export const portalModulesSchema = modulesSchema(PORTAL_MODULES);
export const partnerPortalModulesSchema = modulesSchema(PARTNER_PORTAL_MODULES);
/** Stored modules of a group; what does not fit its audience gives no access at all. */
export function readPortalModules(value: unknown, audience: PortalContactModule): PortalModules {
  const schema = audience === PARTNER_CONTACTS ? partnerPortalModulesSchema : portalModulesSchema;
  const parsed = schema.safeParse(value);
  return parsed.success ? (parsed.data as PortalModules) : {};
}

export type PortalModuleConfig = z.infer<typeof moduleSchema>;
export type PortalModules = Partial<Record<AnyPortalModule, PortalModuleConfig>>;

/** User-type settings; `caseOwner` is read by Portals B when a Case is created. */
export const portalUserTypeSettingsSchema = z
  .strictObject({
    caseOwner: z
      .union([
        z.strictObject({ kind: z.literal("user"), userId: z.uuid() }),
        z.strictObject({ kind: z.literal("assignment_rule"), ruleId: z.string().min(1).max(64) }),
      ])
      .nullable()
      .default(null),
  })
  .default({ caseOwner: null });

export type PortalUserTypeSettings = z.infer<typeof portalUserTypeSettingsSchema>;

/** Whether a field may appear in a portal projection at all (ADR 0019a §4.1). */
export function isPortalExposable(
  field: FieldDefinition,
  module?: string,
  audience: PortalContactModule = "Contacts",
): boolean {
  return (
    !NEVER_EXPOSED.has(field.apiName) &&
    !NEVER_EXPOSED_TYPES.has(field.dataType) &&
    !(audience === PARTNER_CONTACTS && module && PARTNER_HIDDEN[module]?.includes(field.apiName))
  );
}

/** Whether a field a portal shows may also be written there. */
export function isPortalWritable(field: FieldDefinition, module: AnyPortalModule): boolean {
  return !(
    field.readOnly ||
    managedFields(module).has(field.apiName) ||
    SERVER_SET[module]?.includes(field.apiName) ||
    ["lookup", "multi_module_lookup", "autonumber", "subform"].includes(field.dataType)
  );
}

/** What a partner has to fill in to register a deal. */
export const registrationMustHave = (): string[] =>
  moduleFields(DEAL_REGISTRATIONS)
    .filter((field) => field.required && isPortalWritable(field, DEAL_REGISTRATIONS))
    .map((field) => field.apiName);

/** Keys the server sets on create for this module; client values are rejected. */
export function portalServerSetFields(module: AnyPortalModule): readonly string[] {
  return SERVER_SET[module] ?? [];
}

export function moduleFields(module: string): readonly FieldDefinition[] {
  const bundle = Object.hasOwn(fixtureModules, module) ? fixtureModules[module] : undefined;
  return bundle?.metadata.fields ?? [];
}

function managedFields(module: string): ReadonlySet<string> {
  const bundle = Object.hasOwn(fixtureModules, module) ? fixtureModules[module] : undefined;
  return bundle?.managedFields ?? new Set();
}

/**
 * Parses and validates a user-type module matrix against the §3 table and the module
 * metadata. Throws `ValidationError` keyed by `modules.<Module>[.fields]`.
 */
export function validatePortalModules(
  input: unknown,
  audience: PortalContactModule = "Contacts",
): PortalModules {
  const partner = audience === PARTNER_CONTACTS;
  const parsed = (partner ? partnerPortalModulesSchema : portalModulesSchema).safeParse(
    input ?? {},
  );
  if (!parsed.success) {
    throw new ValidationError(
      Object.fromEntries(
        parsed.error.issues.map((i) => [`modules.${i.path.join(".")}`, [i.message]]),
      ),
    );
  }
  const errors: Record<string, string[]> = {};
  const fail = (key: string, message: string) => {
    errors[key] = [...(errors[key] ?? []), message];
  };
  const modules = parsed.data as PortalModules;
  if (partner && Object.values(modules).filter((one) => one?.enabled).length > PARTNER_PORTAL_LIMIT)
    fail("modules", `Choose at most ${PARTNER_PORTAL_LIMIT} modules.`);
  for (const module of portalModulesOf(audience)) {
    const config = modules[module];
    if (!config) continue;
    const allowed = new Set<string>(portalActionsOf(module, audience));
    for (const action of ["view", "create", "edit"] as const) {
      if (config.actions[action] && !allowed.has(action)) {
        fail(`modules.${module}.actions`, `Action "${action}" is not allowed for ${module}.`);
      }
    }
    if (config.enabled && !config.actions.view) {
      fail(`modules.${module}.actions`, "An enabled module needs the view action.");
    }
    if (
      config.scope === "account" &&
      (partner || !PORTAL_MODULE_RULES[module as PortalModule].accountLookup)
    ) {
      fail(`modules.${module}.scope`, `${module} has no account scope.`);
    }
    if (module === "Accounts" && config.scope !== "contact") {
      fail(`modules.${module}.scope`, `${module} has no account scope.`);
    }
    const defs = new Map(moduleFields(module).map((f) => [f.apiName, f]));
    const seen = new Set<string>();
    for (const field of config.fields) {
      const key = `modules.${module}.fields`;
      if (seen.has(field.apiName)) {
        fail(key, `Field "${field.apiName}" is listed twice.`);
        continue;
      }
      seen.add(field.apiName);
      const def = defs.get(field.apiName);
      if (!def) {
        fail(key, `Unknown field "${field.apiName}".`);
        continue;
      }
      if (
        !isPortalExposable(def, module, audience) ||
        // Its rows can name records the portal has no proof for.
        def.subform !== undefined ||
        // Its value could tell a field the portal does not show.
        isCalculated(def)
      ) {
        fail(key, `Field "${field.apiName}" cannot be exposed in a portal.`);
        continue;
      }
      if (field.mode === "edit") {
        const writable = Boolean(config.actions.edit || config.actions.create);
        if (!writable || !isPortalWritable(def, module)) {
          fail(key, `Field "${field.apiName}" cannot be editable in a portal.`);
        }
      }
    }
    // Without these fields no registration could ever be sent.
    if (partner && module === DEAL_REGISTRATIONS && config.enabled && config.actions.create)
      for (const name of registrationMustHave())
        if (!config.fields.some((field) => field.apiName === name && field.mode === "edit"))
          fail(`modules.${module}.fields`, `Field "${name}" has to be editable to create records.`);
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return modules;
}
