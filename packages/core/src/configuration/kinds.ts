import type { AdminPermissionKey } from "../access-gate";

/**
 * Every kind of configuration item a sandbox or a copy to another organization can carry
 * (ADR 0043). A new configuration table has to be entered here or in `LEFT_OUT`.
 */

/** Settings pages the items belong to, by the id of the menu entry. */
export type ItemPage = string;
export type ItemRight = AdminPermissionKey | "administrator";

interface ChildTable {
  table: string;
  /** The column that names the parent. */
  parent: string;
  primaryKey: readonly string[];
  /** Holds one row per version; only the one the parent uses is carried. */
  version?: "version";
}

export interface TableKind {
  store: "table";
  kind: string;
  table: string;
  page: ItemPage;
  right: ItemRight;
  /** Without the organization. */
  primaryKey: readonly string[];
  children?: readonly ChildTable[];
  /** Rows that stand for something deleted or personal. */
  where?: string;
  /** Deleting sets this column instead of removing the row. */
  softDelete?: string;
  /** Always the person who deploys: what the item does runs with that person's rights. */
  runsAs?: string;
  /** Not carried to another organization, as in the reference. */
  sandboxOnly?: true;
}

const right = (page: ItemPage, needs: ItemRight) => ({ page, right: needs });
const byId = { store: "table", primaryKey: ["id"] } as const;

/** In the order they are written: what is named comes before what names it. */
export const TABLE_KINDS: readonly TableKind[] = [
  {
    ...byId,
    ...right("profiles", "administrator"),
    kind: "profile",
    table: "access_profiles",
    children: [
      {
        table: "access_field_permissions",
        parent: "profile_id",
        primaryKey: ["profile_id", "module", "field_api_name"],
      },
    ],
  },
  { ...byId, ...right("roles-sharing", "administrator"), kind: "role", table: "access_roles" },
  { ...byId, ...right("path-finder", "administrator"), kind: "path_finder", table: "path_finders" },
  {
    ...byId,
    ...right("calendar-booking", "manageCalendarBooking"),
    kind: "calendar_booking_form",
    table: "calendar_booking_forms",
    where: "deleted_at IS NULL",
    softDelete: "deleted_at",
  },
  {
    ...byId,
    ...right("roles-sharing", "administrator"),
    kind: "group",
    table: "access_groups",
    children: [
      {
        table: "access_group_members",
        parent: "group_id",
        primaryKey: ["group_id", "member_kind", "member_id"],
      },
    ],
  },
  {
    ...right("roles-sharing", "administrator"),
    store: "table",
    kind: "module_default",
    table: "access_module_defaults",
    primaryKey: ["module"],
  },
  {
    ...byId,
    ...right("roles-sharing", "administrator"),
    kind: "sharing_rule",
    table: "access_sharing_rules",
  },
  {
    ...byId,
    ...right("variables", "administrator"),
    kind: "variable_group",
    table: "variable_groups",
  },
  { ...byId, ...right("variables", "administrator"), kind: "variable", table: "variables" },
  { ...byId, ...right("queries", "administrator"), kind: "query", table: "queries" },
  {
    ...byId,
    ...right("apis-sdks", "administrator"),
    kind: "api_usage_notices",
    table: "api_usage_notice_settings",
    children: [
      {
        table: "api_usage_notice_recipients",
        parent: "settings_id",
        primaryKey: ["settings_id", "user_id"],
      },
    ],
  },
  {
    ...byId,
    ...right("functions", "administrator"),
    kind: "function",
    table: "functions",
    children: [
      {
        table: "function_versions",
        parent: "function_id",
        primaryKey: ["function_id", "version"],
        version: "version",
      },
    ],
  },
  {
    ...byId,
    ...right("client-script", "administrator"),
    kind: "static_resource",
    table: "static_resources",
    children: [
      {
        table: "static_resource_versions",
        parent: "resource_id",
        primaryKey: ["resource_id", "version"],
        version: "version",
      },
    ],
  },
  {
    ...byId,
    ...right("client-script", "administrator"),
    kind: "client_script",
    table: "client_scripts",
    children: [
      {
        table: "client_script_versions",
        parent: "script_id",
        primaryKey: ["script_id", "version"],
        version: "version",
      },
    ],
  },
  {
    ...byId,
    ...right("widgets", "administrator"),
    kind: "widget",
    table: "widgets",
    children: [
      {
        table: "widget_versions",
        parent: "widget_id",
        primaryKey: ["widget_id", "version"],
        version: "version",
      },
      {
        table: "widget_files",
        parent: "widget_id",
        primaryKey: ["widget_id", "version", "path"],
        version: "version",
      },
    ],
  },
  {
    ...byId,
    ...right("ui-builder", "administrator"),
    kind: "ui_component",
    table: "ui_components",
    children: [
      {
        table: "ui_component_versions",
        parent: "component_id",
        primaryKey: ["component_id", "version"],
        version: "version",
      },
      { table: "ui_component_places", parent: "component_id", primaryKey: ["id"] },
    ],
  },
  {
    ...byId,
    ...right("kiosk-studio", "moduleCustomization"),
    kind: "kiosk",
    table: "kiosks",
    children: [{ table: "kiosk_places", parent: "kiosk_id", primaryKey: ["id"] }],
  },
  {
    ...byId,
    ...right("modules-and-fields", "moduleCustomization"),
    kind: "web_tab",
    table: "web_tabs",
  },
  {
    ...byId,
    ...right("circuits", "manageAutomation"),
    kind: "circuit",
    table: "circuits",
    runsAs: "owner_id",
  },
  {
    ...byId,
    ...right("actions", "manageAutomation"),
    kind: "automation_action",
    table: "automation_actions",
  },
  {
    ...byId,
    // Beside the templates that name it, but changed with the right of its own page.
    ...right("templates", "emailSettings"),
    kind: "unsubscribe_link",
    table: "unsubscribe_links",
  },
  {
    ...byId,
    ...right("templates", "manageTemplates"),
    kind: "template_folder",
    table: "email_template_folders",
  },
  {
    ...byId,
    ...right("templates", "manageTemplates"),
    kind: "email_template",
    table: "email_templates",
    children: [{ table: "email_template_shares", parent: "template_id", primaryKey: ["id"] }],
  },
  {
    ...byId,
    ...right("templates", "manageTemplates"),
    kind: "inventory_template_folder",
    table: "inventory_template_folders",
  },
  {
    ...byId,
    ...right("templates", "manageTemplates"),
    kind: "inventory_template",
    table: "inventory_templates",
    children: [
      { table: "inventory_template_shares", parent: "template_id", primaryKey: ["id"] },
      {
        table: "inventory_template_defaults",
        parent: "template_id",
        primaryKey: ["module", "layout_id"],
      },
    ],
  },
  {
    ...byId,
    ...right("workflow-rules", "manageAutomation"),
    kind: "workflow_rule",
    table: "workflow_rules",
  },
  {
    ...byId,
    ...right("assignment-rules", "manageAutomation"),
    kind: "assignment_rule",
    table: "assignment_rules",
  },
  {
    ...byId,
    ...right("connected-workflow", "manageAutomation"),
    kind: "connected_workflow",
    table: "connected_workflows",
  },
  {
    ...byId,
    ...right("approval-processes", "manageAutomation"),
    kind: "approval_process",
    table: "approval_processes",
    where: "deleted_at IS NULL",
    softDelete: "deleted_at",
  },
  {
    ...byId,
    ...right("modules-and-fields", "moduleCustomization"),
    kind: "custom_button",
    table: "custom_buttons",
  },
  {
    ...byId,
    ...right("modules-and-fields", "moduleCustomization"),
    kind: "custom_link",
    table: "custom_links",
  },
  {
    ...byId,
    ...right("wizards", "moduleCustomization"),
    kind: "wizard",
    table: "wizards",
    children: [
      { table: "wizard_defaults", parent: "wizard_id", primaryKey: ["module", "profile_id"] },
    ],
  },
  {
    ...byId,
    ...right("canvas", "moduleCustomization"),
    kind: "canvas_design",
    table: "canvas_designs",
    children: [
      { table: "canvas_template_views", parent: "template_id", primaryKey: ["id"] },
      {
        table: "canvas_assignments",
        parent: "design_id",
        primaryKey: ["module", "layout_id", "profile_id", "kind"],
      },
    ],
  },
  {
    ...byId,
    ...right("reports", "administrator"),
    kind: "report",
    table: "report_definitions",
    where: "deleted_at IS NULL",
    softDelete: "deleted_at",
    children: [{ table: "report_charts", parent: "report_id", primaryKey: ["report_id"] }],
  },
  {
    ...byId,
    ...right("dashboards", "administrator"),
    kind: "dashboard",
    table: "dashboards",
    where: "deleted_at IS NULL",
    softDelete: "deleted_at",
  },
  {
    ...byId,
    ...right("customize-home-page", "customizeHome"),
    kind: "home_page",
    table: "home_pages",
  },
  { ...byId, ...right("teamspace", "manageTeamspace"), kind: "teamspace", table: "teamspaces" },
];

/** Items kept as entries of the record store, by the kind of the entry. */
export interface StateKind {
  store: "state";
  kind: string;
  /** The collection of the record state that holds them. */
  collection:
    | "globalSets"
    | "views"
    | "taxes"
    | "locking"
    | "booking"
    | "thresholds"
    | "cpqRules"
    | "blueprints";
  page: ItemPage;
  right: ItemRight;
  sandboxOnly?: true;
}
export const STATE_KINDS: readonly StateKind[] = [
  {
    store: "state",
    kind: "global_set",
    collection: "globalSets",
    ...right("modules-and-fields", "moduleCustomization"),
  },
  {
    store: "state",
    kind: "view",
    collection: "views",
    ...right("modules-and-fields", "moduleCustomization"),
  },
  { store: "state", kind: "tax", collection: "taxes", ...right("taxes", "manageCurrencies") },
  {
    store: "state",
    kind: "locking",
    collection: "locking",
    ...right("modules-and-fields", "moduleCustomization"),
  },
  {
    store: "state",
    kind: "booking",
    collection: "booking",
    ...right("calendar-booking", "administrator"),
  },
  {
    store: "state",
    kind: "threshold",
    collection: "thresholds",
    ...right("assignment-rules", "manageAutomation"),
  },
  {
    store: "state",
    kind: "blueprint",
    collection: "blueprints",
    ...right("blueprint", "manageAutomation"),
  },
  {
    store: "state",
    kind: "cpq_rule",
    collection: "cpqRules",
    ...right("price-rules", "administrator"),
    sandboxOnly: true,
  },
];

/** Parts of a module's customization. Each is an item of its own, so one field can be deployed. */
export const MODULE_KINDS = [
  "module",
  "field",
  "layout",
  "validation_rule",
  "layout_rule",
  "field_dependency",
  "conversion_mapping",
  "business_card",
  "pipelines",
] as const;
export type ModuleKind = (typeof MODULE_KINDS)[number];
export const isModuleKind = (kind: string): kind is ModuleKind =>
  (MODULE_KINDS as readonly string[]).includes(kind);

export const kindInfo = (kind: string, rowKind?: unknown): { page: ItemPage; right: ItemRight } => {
  if (kind === "canvas_design" && rowKind === "home") return right("canvas", "customizeHome");
  if (kind === "pipelines") return right("pipelines", "moduleCustomization");
  if (isModuleKind(kind)) return right("modules-and-fields", "moduleCustomization");
  const known = [...TABLE_KINDS, ...STATE_KINDS].find((one) => one.kind === kind);
  if (!known) throw new Error("Unknown kind of configuration item.");
  return right(known.page, known.right);
};

/** Always in a copy: everything else names profiles, roles, modules or fields. */
export const REQUIRED_PAGES: readonly ItemPage[] = [
  "profiles",
  "roles-sharing",
  "modules-and-fields",
  "pipelines",
  // A web tab of the menu can show a widget.
  "widgets",
];
export const ITEM_PAGES: readonly ItemPage[] = [
  ...new Set([
    "modules-and-fields",
    "pipelines",
    ...[...TABLE_KINDS, ...STATE_KINDS].map(({ page }) => page),
  ]),
];

/** Copied so that the sandbox works like production; changes there stay there. */
export const ENVIRONMENT_TABLES: readonly string[] = [
  "canvas_ready",
  "inventory_template_ready",
  "translation_settings",
  "translation_languages",
  "client_code_settings",
  "organization_logos",
  // A module of an app is there in the sandbox when it is in production (ADR 0059).
  "installed_apps",
  // Only the reasons for a rejection; the decisions that name them stay where they were made.
  "review_settings",
];
export const ENVIRONMENT_ENTRIES: readonly string[] = [
  "abm",
  "abm_segment",
  "currency",
  "deal_team_settings",
  "kanban",
  "territory",
  "territory_settings",
  "scoring_rule",
  "segmentation",
];
/** Pages whose settings are copied but not deployed. */
export const ENVIRONMENT_PAGES: readonly ItemPage[] = [
  "abm",
  "company-details",
  "currencies",
  "scoring-rules",
  "segmentation",
  "team-selling",
  "territory-management",
  "translations",
];
/** Pages whose settings a sandbox starts without. */
export const LEFT_OUT_PAGES: readonly ItemPage[] = [
  "connections",
  "schedules",
  "webforms",
  "portals",
  "partner-programs",
  "cadences",
  "commandcenter",
  "signals",
  "motivator",
  "compliance-settings",
  "security-policies",
  "trusted-domain",
  "email",
];

/** Tables of settings that stay behind on purpose. The test names this list when one is missing. */
export const LEFT_OUT_TABLES: readonly string[] = [
  "ads_settings",
  "assignment_shells",
  // Only whether webhooks may be sent; a sandbox sends none.
  "automation_settings",
  "cadences",
  "cadence_versions",
  "canvas_versions",
  // Those of production hold in a sandbox; see `governing`.
  "compliance_health",
  "compliance_settings",
  "connections",
  "email_template_files",
  // As with compliance, those of production hold in a sandbox.
  "field_masking",
  "forecast_settings",
  "function_schedules",
  "incentive_plans",
  "inventory_template_files",
  "journeys",
  "journey_versions",
  // Personal: what somebody runs by hand, with templates and people of production.
  "macros",
  "macro_shares",
  // Who may use a server; a sandbox has clients of its own.
  "mcp_servers",
  // Personal browser sessions and their pending mail authorization stay in this environment.
  "mail_oauth_attempts",
  "motivator_channels",
  "motivator_games",
  "motivator_kpis",
  "motivator_settings",
  "motivator_targets",
  "motivator_teams",
  // Which ready-made views of the lists are locked.
  "locked_ready_views",
  // Sender bindings and policy use addresses that belong to this environment.
  "organization_email_addresses",
  "mail_sender_settings",
  // A program is the portal of its partners, and the partners in it are records.
  "partner_programs",
  "partner_settings",
  "portals",
  "portal_user_types",
  "report_schedules",
  "security_policies",
  "signal_definitions",
  "signal_settings",
  // Personal arrangements of lists that people share with each other.
  "split_views",
  // Who is in a team module; the module stays with them (ADR 0046).
  "team_module_members",
  "team_modules",
  "translation_imports",
  "trusted_domains",
  "webform_ab_tests",
  "webform_ab_variants",
  "webform_auto_response_rules",
  "webform_locations",
  "webform_versions",
  "webforms",
  "work_queue_views",
];
