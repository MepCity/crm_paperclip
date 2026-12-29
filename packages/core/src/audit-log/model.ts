/** Settings an entry can be about; the page shows them as "entities" next to the modules. */
export const AUDIT_AREAS = [
  "users",
  "security_policies",
  "trusted_domains",
  "profiles",
  "roles",
  "groups",
  "data_sharing",
  "company_details",
  "company_logo",
  "apps",
  "fiscal_year",
  "hierarchy",
  "forecasts",
  "business_hours",
  "holidays",
  "currencies",
  "taxes",
  "modules_fields",
  "list_views",
  "validation_rules",
  "layout_rules",
  "custom_links",
  "custom_buttons",
  "record_locking",
  "canvas",
  "home_pages",
  "territories",
  "deal_teams",
  "teamspaces",
  "segmentation",
  "abm",
  "web_tabs",
  "kiosks",
  "translations",
  "map_dependency",
  "pipelines",
  "global_sets",
  "tags",
  "email_templates",
  "organization_mail_senders",
  "mail_sending",
  "inventory_templates",
  "unsubscribe_links",
  "webforms",
  "auto_response_rules",
  "portals",
  "ads",
  "workflow_rules",
  "actions",
  "connected_workflows",
  "circuits",
  "assignment_rules",
  "assignment_thresholds",
  "scoring_rules",
  "functions",
  "schedules",
  "client_scripts",
  "static_resources",
  "widgets",
  "variables",
  "queries",
  "api_usage",
  "ui_components",
  "connections",
  "signals",
  "blueprints",
  "price_rules",
  "product_rules",
  "guided_flows",
  "wizards",
  "cadences",
  "approval_processes",
  "review_processes",
  "journeys",
  "recycle_bin",
  "data_backup",
  "sample_data",
  "sandbox",
  "sandbox_deployment",
  "copy_customization",
  "admin_tools",
  "compliance",
  "field_masking",
  "motivator",
  "partner_programs",
  "incentives",
  "mcp_servers",
  "mcp_connections",
] as const;
export type AuditArea = (typeof AUDIT_AREAS)[number];

export const AUDIT_ACTIONS = [
  "created",
  "updated",
  "deleted",
  "restored",
  "purged",
  "converted",
  "merged",
  "cloned",
  "activated",
  "deactivated",
  "installed",
  "uninstalled",
  "published",
  "reordered",
  "note_added",
  "attachment_added",
  "attachment_deleted",
  "locked",
  "unlocked",
  "shared",
  "share_revoked",
  "password_link_created",
  "password_reset",
  "run_started",
  "run_stopped",
  "run_continued",
  "second_factor_enabled",
  "second_factor_disabled",
  "second_factor_removed",
  "downloaded",
  "revealed",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export interface AuditEntry {
  id: string;
  occurredAt: string;
  actorId: string;
  /** Null when the user is not known in this organization any more. */
  actorName: string | null;
  /** The setting, or null for a change of a record. */
  area: AuditArea | null;
  action: AuditAction;
  module: string | null;
  targetId: string | null;
  targetName: string | null;
  /** Whether the record can still be opened; false for settings. */
  open: boolean;
}

export interface AuditQuery {
  /** `setting:<area>` or `record:<module>`. */
  entity?: string | null;
  action?: AuditAction | null;
  actorId?: string | null;
  /** Instants `[from, before)`. */
  from?: Date | null;
  before?: Date | null;
  cursor?: string | null;
  limit?: number;
}

/** One page, newest first; `next` continues after its last entry. */
export interface HistoryPage<T> {
  entries: T[];
  next: string | null;
}

/** `blocked`: the password was right, but the organization is closed to that address. */
export const LOGIN_OUTCOMES = ["success", "failed", "blocked"] as const;
export type LoginOutcome = (typeof LOGIN_OUTCOMES)[number];
export interface LoginEntry {
  id: string;
  occurredAt: string;
  userId: string;
  userName: string | null;
  outcome: LoginOutcome;
  ipAddress: string | null;
  userAgent: string | null;
}
export interface LoginQuery {
  userId?: string | null;
  outcome?: LoginOutcome | null;
  from?: Date | null;
  before?: Date | null;
  cursor?: string | null;
  limit?: number;
}
