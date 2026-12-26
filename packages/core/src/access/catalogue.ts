import { z } from "zod";
import { CURRENCY_FIELD, EXCHANGE_RATE_FIELD } from "../records/currencies";
import { isMadeModule } from "../records/made-modules";

/**
 * Single list of permission keys (ADR 0017 §3). Only features this CRM ships;
 * a toggle that controls nothing is worse than a missing row. When a feature ships,
 * its keys are added here in the same change.
 */
export const SCHEMA_VERSION = 2 as const;

/** Record modules with an `Owner`, in the order the settings screens list them. */
export const OWNED_MODULES = [
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Tasks",
  "Meetings",
  "Calls",
  "Campaigns",
  "Cases",
  "Solutions",
  "Products",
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
] as const;
/** Modules whose access follows their parent record (ADR 0017 §4.3 item 5). */
export const CHILD_MODULES = ["Notes", "Attachments"] as const;
/** Modules an administrator made have an owner and rights of their own as well (ADR 0025). */
export type ModuleApiName = (typeof OWNED_MODULES)[number] | `CustomModule${number}`;
export const MODULE_API_NAMES: readonly string[] = OWNED_MODULES;

export function isCatalogueModule(value: string): value is ModuleApiName {
  return MODULE_API_NAMES.includes(value) || isMadeModule(value);
}

/** The record store and the screens call Meetings "Events"; the catalogue uses "Meetings". */
export function catalogueNameOf(module: string): string {
  return module === "Events" ? "Meetings" : module;
}

/**
 * Record-store modules outside the catalogue whose profile gate is their parent module's
 * (ADR 0017 §4.1). Any other non-catalogue module is denied to non-administrators.
 */
export const RECORD_STORE_PARENT_MODULES: Readonly<Record<string, ModuleApiName>> = {
  DealHistory: "Deals",
  Contact_Roles: "Deals",
  Campaign_Members: "Campaigns",
  Project_Milestones: "Projects",
  Project_Time_Logs: "Projects",
  Project_Templates: "Projects",
};

/** The catalogue module whose profile permission covers `module`, or `module` itself. */
export function profileModuleOf(module: string): string {
  return RECORD_STORE_PARENT_MODULES[module] ?? module;
}

/** Never hidden for any profile (ADR 0017 §4.2). */
export const MANAGED_SYSTEM_FIELDS: readonly string[] = [
  "id",
  "Created_By",
  "Modified_By",
  "Created_Time",
  "Modified_Time",
  // An amount is unreadable without its currency, and totals convert with the record's rate.
  CURRENCY_FIELD,
  EXCHANGE_RATE_FIELD,
];

const moduleName = z.custom<ModuleApiName>(
  (value) => typeof value === "string" && isCatalogueModule(value),
  "Unknown module.",
);
const moduleList = z.array(moduleName).refine((l) => new Set(l).size === l.length, "duplicate");

const moduleActions = z.object({
  view: z.boolean(),
  create: z.boolean(),
  edit: z.boolean(),
  delete: z.boolean(),
});

const NO_ACTIONS = { view: false, create: false, edit: false, delete: false };
/** Modules that came after the first profiles were stored (ADR 0022). */
const ADDED_MODULES: readonly string[] = [
  "Sales_Orders",
  "Purchase_Orders",
  "Vendors",
  "Price_Books",
  "Services__s",
  "Appointments__s",
  "Partner_Companies",
  "Partner_Contacts",
  "Deal_Registrations",
  "Projects",
];

const reportsFeature = z.object({
  view: z.boolean(),
  manage: z.boolean(),
  schedule: z.boolean(),
  export: z.boolean(),
});
const analyticsFeature = z.object({ view: z.boolean(), manage: z.boolean(), export: z.boolean() });
const documentsFeature = z.object({
  view: z.boolean(),
  createTeamFolder: z.boolean(),
  associateTeamFolder: z.boolean(),
  editTeamFolder: z.boolean(),
});
const crudFeature = z.object({
  view: z.boolean(),
  create: z.boolean(),
  edit: z.boolean(),
  delete: z.boolean(),
});
const feedsFeature = z.object({ view: z.boolean(), post: z.boolean() });
const cadencesFeature = z.object({
  view: z.boolean().default(true),
  manage: z.boolean().default(false),
});
const journeysFeature = z.object({
  view: z.boolean().default(false),
});
const appointmentsFeature = z.object({
  complete: z.boolean(),
  reschedule: z.boolean(),
  cancel: z.boolean(),
});
/** Access of AI clients with the rights of the person (ADR 0062): reading apart from acting. */
const mcpFeature = z.object({ getData: z.boolean(), executeActions: z.boolean() });
const NO_MCP = { getData: false, executeActions: false };
const forecastsFeature = z.object({ view: z.boolean() });
const attachmentsFeature = z.object({
  view: z.boolean(),
  create: z.boolean(),
  delete: z.boolean(),
});

export const profilePermissionsSchema = z.object({
  schemaVersion: z.union([z.literal(1), z.literal(2)]).default(SCHEMA_VERSION),
  modules: z
    .object(
      Object.fromEntries(
        OWNED_MODULES.map((m) => [
          m,
          // Without a stored setting nothing is allowed; a migration (0060, 0090, 0286) copies one per profile.
          ADDED_MODULES.includes(m) ? moduleActions.default(NO_ACTIONS) : moduleActions,
        ]),
      ) as unknown as Record<(typeof OWNED_MODULES)[number], typeof moduleActions>,
    )
    .catchall(z.unknown())
    .transform((modules, ctx): Record<ModuleApiName, z.infer<typeof moduleActions>> => {
      const result: Record<string, z.infer<typeof moduleActions>> = {};
      for (const [name, value] of Object.entries(modules)) {
        // Unknown keys are dropped; the rights of a made module have to be complete.
        if (!isCatalogueModule(name)) continue;
        const actions = moduleActions.safeParse(value);
        if (actions.success) result[name] = actions.data;
        else ctx.addIssue({ code: "custom", message: "Invalid rights.", path: [name] });
      }
      return result as Record<ModuleApiName, z.infer<typeof moduleActions>>;
    }),
  features: z.object({
    reports: reportsFeature,
    analytics: analyticsFeature,
    documents: documentsFeature,
    notes: crudFeature,
    attachments: attachmentsFeature,
    // Profiles stored before Feeds shipped have no key: both default to allowed.
    feeds: feedsFeature.default({ view: true, post: true }),
    // Profiles stored before Cadences shipped have no key: view defaults to true, manage to false (ADR 0019 §4).
    cadences: cadencesFeature.default({ view: true, manage: false }),
    // Profiles stored before Journeys shipped have no key: view defaults to false (ADR 0019 §4).
    journeys: journeysFeature.default({ view: false }),
    // Profiles stored before Appointments shipped may do what editing one allows.
    appointments: appointmentsFeature.default({ complete: true, reschedule: true, cancel: true }),
    // Profiles stored before Forecasts shipped have no key: view defaults to true.
    forecasts: forecastsFeature.default({ view: true }),
    // Rules around the product lines of documents: only administrators until a profile says otherwise.
    priceRules: crudFeature.default(NO_ACTIONS),
    productRules: crudFeature.default(NO_ACTIONS),
    // Account-based marketing: `view` opens the page, the others are about its segments.
    abm: crudFeature.default(NO_ACTIONS),
    // Only administrators until a profile says otherwise.
    mcp: mcpFeature.default(NO_MCP),
  }),
  importModules: moduleList,
  exportModules: moduleList,
  email: z.object({ send: moduleList, mass: moduleList, delete: moduleList }),
  tools: z.object({
    massUpdate: moduleList,
    massDelete: moduleList,
    changeOwner: moduleList,
    massTransfer: moduleList,
    convert: moduleList,
    share: moduleList,
    printView: moduleList,
    findAndMerge: moduleList,
    manageViews: z.boolean(),
    tags: z.boolean(),
    recordTimeline: z.boolean(),
    // Profiles stored before team selling have no key: whoever edits a deal manages its team.
    manageDealTeam: z.boolean().default(true),
    onlyListSubordinates: z.boolean(),
    enrollInCadence: moduleList.default(["Leads", "Contacts", "Deals"]),
    // Profiles stored before record locking have no key: an administrator grants it.
    lock: moduleList.default([]),
  }),
  admin: z.object({
    userManagement: z.boolean(),
    moduleCustomization: z.boolean(),
    manageCurrencies: z.boolean(),
    customizeHome: z.boolean(),
    manageAutomation: z.boolean(),
    manageTemplates: z.boolean(),
    emailSettings: z.boolean(),
    dataManagement: z.boolean(),
    manageWebforms: z.boolean().default(false),
    manageCalendarBooking: z.boolean().default(false),
    manageJourneys: z.boolean().default(false),
    manageIntegrations: z.boolean().default(false),
    managePortals: z.boolean().default(false),
    manageCompliance: z.boolean().default(false),
    manageMotivator: z.boolean().default(false),
    manageMcpServers: z.boolean().default(false),
    manageIncentives: z.boolean().default(false),
    manageTeamspace: z.boolean().default(false),
    createTeamModule: z.boolean().default(false),
    manageSandbox: z.boolean().default(false),
    managePartners: z.boolean().default(false),
    manageAbm: z.boolean().default(false),
    viewAllRecords: moduleList,
    modifyAllRecords: moduleList,
  }),
});

export type ProfilePermissions = z.infer<typeof profilePermissionsSchema>;

/** Strict schema for writes: unknown keys are rejected. */
export const profilePermissionsWriteSchema = profilePermissionsSchema.strict();

/**
 * Read path: unknown keys are dropped (zod objects strip by default). An administrator's profile
 * is never edited, so a right that is younger than the stored profile is one they have.
 */
export function parseStoredPermissions(value: unknown, kind?: string): ProfilePermissions {
  const permissions = profilePermissionsSchema.parse(value);
  if (kind !== "administrator") return permissions;
  const { priceRules, productRules, abm, mcp } = administratorPermissions().features;
  return {
    ...permissions,
    features: { ...permissions.features, priceRules, productRules, abm, mcp },
  };
}

const all = (): ModuleApiName[] => [...OWNED_MODULES];

/** Administrator: every key true, every module listed. Not editable. */
export function administratorPermissions(opts?: { schemaVersion?: 2 }): ProfilePermissions;
export function administratorPermissions(opts: { schemaVersion: 1 }): Record<string, unknown>;
export function administratorPermissions(opts?: {
  schemaVersion?: 1 | 2;
}): ProfilePermissions | Record<string, unknown> {
  const version = opts?.schemaVersion ?? SCHEMA_VERSION;
  const full = { view: true, create: true, edit: true, delete: true };
  const adminPart =
    version === 1
      ? {
          userManagement: true,
          moduleCustomization: true,
          manageCurrencies: true,
          customizeHome: true,
          manageAutomation: true,
          manageTemplates: true,
          emailSettings: true,
          dataManagement: true,
          viewAllRecords: all(),
          modifyAllRecords: all(),
        }
      : {
          userManagement: true,
          moduleCustomization: true,
          manageCurrencies: true,
          customizeHome: true,
          manageAutomation: true,
          manageTemplates: true,
          emailSettings: true,
          dataManagement: true,
          manageWebforms: true,
          manageCalendarBooking: true,
          manageJourneys: true,
          manageIntegrations: true,
          managePortals: true,
          manageCompliance: true,
          manageMotivator: true,
          manageMcpServers: true,
          manageIncentives: true,
          manageTeamspace: true,
          createTeamModule: true,
          manageSandbox: true,
          managePartners: true,
          manageAbm: true,
          viewAllRecords: all(),
          modifyAllRecords: all(),
        };

  return {
    schemaVersion: version,
    modules: Object.fromEntries(OWNED_MODULES.map((m) => [m, { ...full }])) as Record<
      ModuleApiName,
      typeof full
    >,
    features:
      version === 1
        ? {
            reports: { view: true, manage: true, schedule: true, export: true },
            analytics: { view: true, manage: true, export: true },
            documents: {
              view: true,
              createTeamFolder: true,
              associateTeamFolder: true,
              editTeamFolder: true,
            },
            notes: { ...full },
            attachments: { view: true, create: true, delete: true },
            feeds: { view: true, post: true },
          }
        : {
            reports: { view: true, manage: true, schedule: true, export: true },
            analytics: { view: true, manage: true, export: true },
            documents: {
              view: true,
              createTeamFolder: true,
              associateTeamFolder: true,
              editTeamFolder: true,
            },
            notes: { ...full },
            attachments: { view: true, create: true, delete: true },
            feeds: { view: true, post: true },
            cadences: { view: true, manage: true },
            journeys: { view: true },
            appointments: { complete: true, reschedule: true, cancel: true },
            forecasts: { view: true },
            priceRules: { ...full },
            productRules: { ...full },
            abm: { ...full },
            mcp: { getData: true, executeActions: true },
          },
    importModules: all(),
    exportModules: all(),
    email: { send: all(), mass: all(), delete: all() },
    tools:
      version === 1
        ? {
            massUpdate: all(),
            massDelete: all(),
            changeOwner: all(),
            massTransfer: all(),
            convert: ["Leads"],
            share: all(),
            printView: all(),
            findAndMerge: all(),
            manageViews: true,
            tags: true,
            recordTimeline: true,
            onlyListSubordinates: false,
          }
        : {
            massUpdate: all(),
            massDelete: all(),
            changeOwner: all(),
            massTransfer: all(),
            convert: ["Leads"],
            share: all(),
            printView: all(),
            findAndMerge: all(),
            manageViews: true,
            tags: true,
            recordTimeline: true,
            manageDealTeam: true,
            onlyListSubordinates: false,
            enrollInCadence: all(),
            lock: all(),
          },
    admin: adminPart,
  };
}

/**
 * Standard: Administrator minus every `admin.*` permission. The reference also drops a few
 * export/print entries of modules we do not ship, so there is nothing further to remove.
 */
export function standardPermissions(opts?: { schemaVersion?: 2 }): ProfilePermissions;
export function standardPermissions(opts: { schemaVersion: 1 }): Record<string, unknown>;
export function standardPermissions(opts?: {
  schemaVersion?: 1 | 2;
}): ProfilePermissions | Record<string, unknown> {
  const version = opts?.schemaVersion ?? SCHEMA_VERSION;
  const base = administratorPermissions(opts as { schemaVersion?: 2 });
  const adminPart =
    version === 1
      ? {
          userManagement: false,
          moduleCustomization: false,
          manageCurrencies: false,
          customizeHome: false,
          manageAutomation: false,
          manageTemplates: false,
          emailSettings: false,
          dataManagement: false,
          viewAllRecords: [],
          modifyAllRecords: [],
        }
      : {
          userManagement: false,
          moduleCustomization: false,
          manageCurrencies: false,
          customizeHome: false,
          manageAutomation: false,
          manageTemplates: false,
          emailSettings: false,
          dataManagement: false,
          manageWebforms: false,
          manageCalendarBooking: false,
          manageJourneys: false,
          manageIntegrations: false,
          managePortals: false,
          manageCompliance: false,
          manageMotivator: false,
          manageMcpServers: false,
          manageIncentives: false,
          manageTeamspace: false,
          createTeamModule: false,
          manageSandbox: false,
          managePartners: false,
          manageAbm: false,
          viewAllRecords: [],
          modifyAllRecords: [],
        };
  if (version === 1) {
    return {
      ...base,
      admin: adminPart,
    };
  }
  return {
    ...base,
    features: {
      ...base.features,
      cadences: { view: true, manage: false },
      journeys: { view: false },
      priceRules: { ...NO_ACTIONS },
      productRules: { ...NO_ACTIONS },
      abm: { ...NO_ACTIONS },
      mcp: { ...NO_MCP },
    },
    tools: {
      ...base.tools,
      enrollInCadence: ["Leads", "Contacts", "Deals"],
    },
    admin: adminPart,
  };
}

/** Sections of a Standard profile that may still be edited (spec §2.2): modules and features. */
export const STANDARD_EDITABLE_SECTIONS = ["modules", "features"] as const;

export const ADMINISTRATOR_NAME = "Administrator";
export const STANDARD_NAME = "Standard";
export const ROOT_ROLE_NAME = "CEO";
export const MANAGER_ROLE_NAME = "Manager";

/** Everyone reads the catalogue records: a price book is a price list and a service is booked. */
const PUBLIC_READ_MODULES: readonly string[] = ["Products", "Price_Books", "Services__s"];

/** Module defaults of a fresh organisation: private except the above (ADR 0017 §10, 0022). */
export function seedModuleDefaults(): {
  module: ModuleApiName;
  level: "private" | "public_read";
}[] {
  return OWNED_MODULES.map((module) => ({
    module,
    level: PUBLIC_READ_MODULES.includes(module) ? "public_read" : "private",
  }));
}
