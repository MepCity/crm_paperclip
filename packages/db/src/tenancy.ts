import type pg from "pg";

export type TableContract = {
  /** Trusted adapter metadata, never a request identifier. All tables are in public. */
  name: string;
  privileges: readonly ("SELECT" | "INSERT" | "UPDATE" | "DELETE")[];
};

/** Installed CRM families are always checked, including when another adapter starts. */
export const definitionTableContracts: readonly TableContract[] = [
  { name: "report_definitions", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "report_user_state", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "report_charts", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "dashboards", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "deleted_dashboard_components", privileges: ["SELECT", "INSERT", "DELETE"] },
  { name: "dashboard_user_state", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "assignment_shells", privileges: ["SELECT", "INSERT"] },
  { name: "organization_email_addresses", privileges: ["SELECT", "INSERT"] },
];

export const accessTableContracts: readonly TableContract[] = [
  { name: "access_profiles", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "access_field_permissions", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "access_roles", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "access_groups", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "access_group_members", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "access_module_defaults", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "access_sharing_rules", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "member_access", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "access_versions", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "installed_apps", privileges: ["SELECT", "INSERT", "DELETE"] },
];

export const chatTableContracts: readonly TableContract[] = [
  { name: "chat_conversations", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "chat_members", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "chat_messages", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "chat_thread_reads", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "chat_stars", privileges: ["SELECT", "INSERT", "DELETE"] },
  { name: "chat_presence", privileges: ["SELECT", "INSERT", "UPDATE"] },
];

export const feedTableContracts: readonly TableContract[] = [
  { name: "feed_posts", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "feed_comments", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "feed_likes", privileges: ["SELECT", "INSERT", "DELETE"] },
  { name: "feed_mentions", privileges: ["SELECT", "INSERT", "DELETE"] },
  { name: "feed_follows", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

export const approvalTableContracts: readonly TableContract[] = [
  { name: "approval_processes", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "approval_requests", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "approval_request_approvers", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "approval_actions", privileges: ["SELECT", "INSERT"] },
  { name: "review_settings", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "notifications", privileges: ["SELECT", "INSERT", "UPDATE"] },
];

export const webformTableContracts: readonly TableContract[] = [
  { name: "webforms", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "webform_versions", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "webform_locations", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "webform_submissions", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "webform_daily_stats", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "webform_auto_response_rules", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "webform_ab_tests", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "webform_ab_variants", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "webform_ab_visitors", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "public_rate_limits", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

export const cadenceTableContracts: readonly TableContract[] = [
  { name: "cadences", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "cadence_versions", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "cadence_enrollments", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "cadence_step_runs", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

export const journeyTableContracts: readonly TableContract[] = [
  { name: "journeys", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "journey_versions", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "journey_instances", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "journey_transition_runs", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "path_finders", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "path_finder_versions", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "path_finder_trails", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "path_finder_visits", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "path_finder_events", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "path_finder_conversion_keys", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "path_finder_daily", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "journey_due_actions", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

export const adsTableContracts: readonly TableContract[] = [
  { name: "ads_settings", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "ad_campaigns", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "ad_groups", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "ad_keywords", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "ad_items", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "record_attributions", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

export const portalTableContracts: readonly TableContract[] = [
  { name: "portals", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "portal_user_types", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "portal_identities", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "portal_tokens", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "portal_sessions", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "portal_auth_events", privileges: ["SELECT", "INSERT"] },
];

/** Durable state of the in-memory record engine (ADR 0020). */
export const recordStoreTableContracts: readonly TableContract[] = [
  { name: "record_store_heads", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "record_store_entries", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "record_store_commits", privileges: ["SELECT", "INSERT", "DELETE"] },
];

/** Documents module (ADR 0008, Addendum B). */
export const documentTableContracts: readonly TableContract[] = [
  { name: "content_blobs", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "document_nodes", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "document_versions", privileges: ["SELECT", "INSERT", "DELETE"] },
  { name: "document_shares", privileges: ["SELECT", "INSERT", "DELETE"] },
  { name: "record_files", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

export const mailContentTableContracts: readonly TableContract[] = [
  { name: "email_template_folders", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "email_templates", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "email_template_shares", privileges: ["SELECT", "INSERT", "DELETE"] },
  { name: "email_template_favorites", privileges: ["SELECT", "INSERT", "DELETE"] },
  { name: "email_template_files", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "mail_drafts", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "mail_draft_attachments", privileges: ["SELECT", "INSERT", "DELETE"] },
];

/** Templates of printed documents (ADR 0048). */
export const inventoryTemplateTableContracts: readonly TableContract[] = [
  "inventory_template_folders",
  "inventory_templates",
  "inventory_template_shares",
  "inventory_template_favorites",
  "inventory_template_files",
  "inventory_template_defaults",
  "inventory_template_ready",
  // Runs of a mail merge (ADR 0052).
  "document_merges",
].map((name) => ({ name, privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] }));

/** Connected mailboxes, their messages and what waits to be sent (ADR 0009 Addendum B). */
export const mailboxTableContracts: readonly TableContract[] = [
  { name: "mail_sender_settings", privileges: ["SELECT"] },
  ...[
    "mail_mailboxes",
    "mail_oauth_attempts",
    "mail_credentials",
    "mail_sync_states",
    "mail_threads",
    "mail_bodies",
    "mail_body_images",
    "mail_messages",
    "mail_attachments",
    "mail_links",
    "mail_outbox",
    "mail_receive_skips",
  ].map((name): TableContract => ({ name, privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] })),
];

/** Unsubscribe links, addresses that want no mail, and mail to many records (ADR 0051). */
export const massMailTableContracts: readonly TableContract[] = [
  "unsubscribe_links",
  "mail_opt_outs",
  "mass_mails",
  "mass_mail_recipients",
  "mass_mail_days",
].map((name) => ({ name, privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] }));

/** Macros and what became of each run (ADR 0055). */
export const macroTableContracts: readonly TableContract[] = [
  "macros",
  "macro_shares",
  "macro_runs",
  "macro_run_records",
].map((name) => ({ name, privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] }));

/** Workflow and assignment rules with their execution log (ADR 0013). */
export const automationTableContracts: readonly TableContract[] = [
  { name: "workflow_rules", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "assignment_rules", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "assignment_turns", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "automation_actions", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "connected_workflows", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "connected_records", privileges: ["SELECT", "INSERT"] },
  { name: "circuits", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "circuit_runs", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "circuit_steps", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "automation_runs", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "automation_settings", privileges: ["SELECT", "INSERT", "UPDATE"] },
];

/** Favourite, own default and last use of a view; the views themselves live in the record store. */
export const customViewTableContracts: readonly TableContract[] = [
  { name: "custom_view_user_state", privileges: ["SELECT", "INSERT", "UPDATE"] },
];

/** Designs of record pages and lists. */
export const canvasTableContracts: readonly TableContract[] = [
  "canvas_designs",
  "canvas_versions",
  "canvas_assignments",
  "canvas_ready",
  "canvas_template_views",
].map((name) => ({ name, privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] }));

/** What each user opened last (bottom bar "Recent Items"). */
export const recentItemTableContracts: readonly TableContract[] = [
  { name: "recent_items", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

/** Personal notes over the pages (migration 0321). */
export const stickyNoteTableContracts: readonly TableContract[] = [
  { name: "sticky_notes", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

/** What each person keeps for the command window (migration 0322). */
export const commandWindowTableContracts: readonly TableContract[] = [
  { name: "command_window_state", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "command_shortcuts", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

/** Queues people make for the work queue page, and what each person chose there. */
export const workQueueTableContracts: readonly TableContract[] = [
  { name: "work_queue_views", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "work_queue_preferences", privileges: ["SELECT", "INSERT", "UPDATE"] },
];

/** Split views of the module lists, the one each person opens first, and locked ready-made views. */
export const splitViewTableContracts: readonly TableContract[] = [
  { name: "split_views", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "split_view_defaults", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "locked_ready_views", privileges: ["SELECT", "INSERT", "DELETE"] },
];

/** Report schedules and the record of each run (A5-20). */
export const reportScheduleTableContracts: readonly TableContract[] = [
  { name: "report_schedules", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "report_schedule_runs", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

/** Functions people write and their schedules (migrations 0145 and 0146). */
export const functionTableContracts: readonly TableContract[] = [
  { name: "functions", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "function_versions", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "function_runs", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "deleted_function_runs", privileges: ["SELECT", "INSERT", "DELETE"] },
  { name: "function_schedules", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

/** Variables, queries and connections (ADR 0035). */
export const developerTableContracts: readonly TableContract[] = [
  { name: "variable_groups", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "variables", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "queries", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "connections", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "api_usage", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "api_usage_notice_settings", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "api_usage_notice_recipients", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

/** Clients people connected and their tokens (ADR 0062). */
export const mcpTableContracts: readonly TableContract[] = [
  ...["mcp_servers", "mcp_grants", "mcp_tokens", "mcp_request_keys"].map(
    (name): TableContract => ({ name, privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] }),
  ),
  { name: "mcp_call_logs", privileges: ["SELECT", "INSERT", "DELETE"] },
];

/** What customers did, and who hears of it (ADR 0039). */
export const signalTableContracts: readonly TableContract[] = [
  "signal_definitions",
  "signal_settings",
  "signal_preferences",
  "signals",
].map((name) => ({ name, privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] }));

/** Changes of settings and sign-ins; append-only for the application. */
export const securityTableContracts: readonly TableContract[] = [
  { name: "audit_log", privileges: ["SELECT", "INSERT"] },
  { name: "login_history", privileges: ["SELECT", "INSERT"] },
];

/** Durable job queue (ADR 0010); claims cross organizations only through its three functions. */
export const jobTableContracts: readonly TableContract[] = [
  { name: "jobs", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

export const activityAutomationTableContracts: readonly TableContract[] = [
  { name: "activity_reminders", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "activity_series", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "activity_occurrences", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

/** Calendar invitations, preferences and unavailability (migrations 0035, 0036 and 0067). */
export const calendarTableContracts: readonly TableContract[] = [
  { name: "calendar_unavailability", privileges: ["SELECT", "INSERT", "DELETE"] },
  { name: "calendar_invitation_states", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "calendar_incoming_invitations", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "calendar_processed_messages", privileges: ["SELECT", "INSERT"] },
  { name: "calendar_preferences", privileges: ["SELECT", "INSERT", "UPDATE"] },
];

const identityTables = new Set([
  "users",
  "accounts",
  "sessions",
  "verifications",
  "organizations",
  "memberships",
  "invitations",
  "public_endpoint_keys",
  "password_reset_links",
  "password_history",
  "user_second_factors",
  "user_recovery_codes",
]);

function unsafe(): never {
  // Do not expose catalog details, database messages or key values to callers.
  throw new Error("Unsafe CRM persistence configuration");
}

export const forecastTableContracts: readonly TableContract[] = [
  { name: "forecast_settings", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "forecasts", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "forecast_targets", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

export const securityPolicyTableContracts: readonly TableContract[] = [
  { name: "security_policies", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "trusted_domains", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

export const customActionTableContracts: readonly TableContract[] = [
  { name: "custom_links", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "custom_buttons", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

export const webTabTableContracts: readonly TableContract[] = [
  { name: "web_tabs", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

export const homePageTableContracts: readonly TableContract[] = [
  { name: "home_pages", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "home_page_users", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "organization_logos", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

export const teamspaceTableContracts: readonly TableContract[] = [
  { name: "teamspaces", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "teamspace_users", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "team_modules", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "team_module_members", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

export const kioskTableContracts: readonly TableContract[] = [
  "kiosks",
  "kiosk_places",
  "kiosk_runs",
].map((name) => ({ name, privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] }));
export const uiComponentTableContracts: readonly TableContract[] = [
  { name: "ui_components", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "ui_component_versions", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "ui_component_places", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

export const clientCodeTableContracts: readonly TableContract[] = [
  "client_code_settings",
  "client_scripts",
  "client_script_versions",
  "static_resources",
  "static_resource_versions",
  "widgets",
  "widget_versions",
  "widget_files",
].map((name) => ({ name, privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] }));
export const wizardTableContracts: readonly TableContract[] = [
  { name: "wizards", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "wizard_defaults", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "wizard_drafts", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "wizard_submissions", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

export const translationTableContracts: readonly TableContract[] = [
  { name: "translation_settings", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "translation_languages", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "translation_imports", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

export const dataAdminTableContracts: readonly TableContract[] = [
  { name: "data_backup_schedules", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "data_backups", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "data_backup_log", privileges: ["SELECT", "INSERT"] },
  { name: "admin_tool_deletions", privileges: ["SELECT", "INSERT"] },
];

/** Imports and exports of the last seven days (ADR 0020). */
export const transferTableContracts: readonly TableContract[] = [
  { name: "transfer_imports", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "transfer_exports", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

/** Which fields are masked, for whom, and what leaves the application instead (ADR 0053). */
export const maskingTableContracts: readonly TableContract[] = [
  { name: "field_masking", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];

/** Personal data, consents and the requests of the people concerned (ADR 0042). */
export const complianceTableContracts: readonly TableContract[] = [
  "compliance_settings",
  "compliance_records",
  "compliance_consents",
  "compliance_history",
  "compliance_requests",
  "compliance_links",
  "compliance_erasures",
  "compliance_health",
].map((name) => ({ name, privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] }));

/** Copies of the configuration to try changes in, and what was deployed from them (ADR 0043). */
export const sandboxTableContracts: readonly TableContract[] = [
  "sandboxes",
  "sandbox_users",
  "sandbox_baseline",
  "sandbox_deployments",
  "configuration_transfers",
].map((name) => ({ name, privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] }));

export const motivatorTableContracts: readonly TableContract[] = [
  "motivator_settings",
  "motivator_kpis",
  "motivator_targets",
  "motivator_teams",
  "motivator_games",
  "motivator_results",
  "motivator_channels",
].map((name) => ({ name, privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] }));

/** Partner programs, memberships and their history (ADR 0047). */
export const partnerTableContracts: readonly TableContract[] = [
  { name: "partner_programs", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "partner_memberships", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "partner_membership_events", privileges: ["SELECT", "INSERT"] },
  { name: "partner_company_merges", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "partner_settings", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
];
/** The history and the decisions of incentives can be added to and never changed (ADR 0045). */
export const incentiveTableContracts: readonly TableContract[] = [
  { name: "incentive_plans", privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] },
  { name: "incentive_commissions", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "incentive_payments", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "incentive_entries", privileges: ["SELECT", "INSERT", "UPDATE"] },
  { name: "incentive_decisions", privileges: ["SELECT", "INSERT"] },
  { name: "incentive_history", privileges: ["SELECT", "INSERT"] },
];

const TABLE_PRIVILEGES = [
  "SELECT",
  "INSERT",
  "UPDATE",
  "DELETE",
  "TRUNCATE",
  "REFERENCES",
  "TRIGGER",
];

/**
 * What the check below asks about every table, by the oid of the table. Each question is put once
 * for all tables: asked table by table, the thousands of round trips kept whoever came first after
 * a start waiting.
 */
async function catalogFacts(client: pg.PoolClient, tables: readonly number[]) {
  const ask = async <Row extends object>(sql: string, ...values: unknown[]) => {
    const { rows } = await client.query<Row & { of_table: number }>(sql, [tables, ...values]);
    const byTable = new Map<number, Row[]>();
    for (const row of rows) {
      const known = byTable.get(row.of_table);
      if (known) known.push(row);
      else byTable.set(row.of_table, [row]);
    }
    return byTable;
  };
  return {
    access: await ask<{ writes: boolean; any: boolean }>(
      `select t as of_table,
      has_any_column_privilege(current_user,t,'INSERT,UPDATE,REFERENCES')
        or has_table_privilege(current_user,t,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as writes,
      has_any_column_privilege(current_user,t,'SELECT,INSERT,UPDATE,REFERENCES')
        or has_table_privilege(current_user,t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as any
      from unnest($1::oid[]) t`,
    ),
    keys: await ask<{
      indisprimary: boolean;
      indisunique: boolean;
      first: number;
      columns: string[];
    }>(
      `select i.indrelid as of_table, i.indisprimary, i.indisunique, i.indkey[0] as first,
      (select array_agg(a.attname::text order by k.ord) from unnest(i.indkey::smallint[]) with ordinality k(num,ord)
       join pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.num where k.ord <= i.indnkeyatts) as columns
      from pg_index i where i.indrelid=any($1::oid[]) and (i.indisunique or i.indisprimary)`,
    ),
    foreignKeys: await ask<{ first: number; target_first: boolean }>(
      `select con.conrelid as of_table, con.conkey[1] as first,
      a.attname='organization_id' as target_first
      from pg_constraint con join pg_class target on target.oid=con.confrelid
      join pg_attribute a on a.attrelid=target.oid and a.attnum=con.confkey[1]
      where con.conrelid=any($1::oid[]) and con.contype='f'
      and exists(select 1 from pg_attribute ta where ta.attrelid=target.oid and ta.attname='organization_id' and not ta.attisdropped)`,
    ),
    policies: await ask<{
      polcmd: string;
      polpermissive: boolean;
      app_only: boolean;
      using_expression: string | null;
      check_expression: string | null;
    }>(
      `select polrelid as of_table, polcmd, polpermissive,
      polroles = array[(select oid from pg_roles where rolname='crm_app')] as app_only,
      pg_get_expr(polqual, polrelid) as using_expression,
      pg_get_expr(polwithcheck, polrelid) as check_expression
      from pg_policy where polrelid=any($1::oid[])`,
    ),
    grants: await ask<{
      privilege: string;
      allowed: boolean;
      auth_allowed: boolean;
      grantable: boolean;
    }>(
      `select t as of_table, privilege,
      has_table_privilege(current_user,t,privilege) as allowed,
      has_table_privilege('crm_auth',t,privilege) as auth_allowed,
      has_table_privilege(current_user,t,privilege || ' WITH GRANT OPTION') as grantable
      from unnest($1::oid[]) t cross join unnest($2::text[]) privilege`,
      TABLE_PRIVILEGES,
    ),
    columnGrants: await ask<{
      auth_allowed: boolean;
      references_allowed: boolean;
      select_allowed: boolean;
      insert_allowed: boolean;
      update_allowed: boolean;
    }>(
      `select attrelid as of_table,
      has_column_privilege('crm_auth',attrelid,attnum,'SELECT,INSERT,UPDATE,REFERENCES') as auth_allowed,
      has_column_privilege(current_user,attrelid,attnum,'REFERENCES') as references_allowed,
      has_column_privilege(current_user,attrelid,attnum,'SELECT') as select_allowed,
      has_column_privilege(current_user,attrelid,attnum,'INSERT') as insert_allowed,
      has_column_privilege(current_user,attrelid,attnum,'UPDATE') as update_allowed
      from pg_attribute where attrelid=any($1::oid[]) and attnum>0 and not attisdropped`,
    ),
  };
}

/** Validate on startup/first use, as the actual runtime connection. No owner connection. */
export async function assertRuntimeCatalog(
  client: pg.PoolClient,
  tables: readonly TableContract[],
): Promise<void> {
  const role = (
    await client.query(`select current_user = 'crm_app' as app,
    rolsuper or rolbypassrls or rolcreatedb or rolcreaterole as elevated,
    exists(select 1 from pg_roles other where other.rolname <> current_user
      and pg_has_role(current_user, other.oid, 'MEMBER')) as owner_member
    from pg_roles where rolname = current_user`)
  ).rows[0];
  if (!role?.app || role.elevated || role.owner_member) unsafe();
  if (
    (
      await client.query(`select exists(select 1 from pg_namespace where nspname !~ '^pg_'
      and nspname <> 'information_schema' and has_schema_privilege(current_user,oid,'CREATE')) as ddl,
    has_database_privilege(current_user, current_database(), 'CREATE,TEMPORARY') as db_ddl`)
    ).rows.some((row) => row.ddl || row.db_ddl)
  )
    unsafe();

  const helper =
    await client.query(`select p.prosecdef, p.provolatile, p.prosrc, p.prorettype = 'uuid'::regtype as uuid,
    pg_get_userbyid(p.proowner) as owner,
    has_function_privilege(current_user, p.oid, 'EXECUTE') as executable
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='current_org_id' and p.pronargs=0`);
  if (
    helper.rows.length !== 1 ||
    helper.rows.some(
      (fn) =>
        fn.prosecdef ||
        fn.provolatile !== "s" ||
        !fn.uuid ||
        fn.prosrc.replace(/\s/g, "").toLowerCase() !==
          "selectnullif(current_setting('app.org_id',true),'')::uuid" ||
        fn.owner !== "crm_owner" ||
        !fn.executable,
    )
  )
    unsafe();

  const installed = [
    ...definitionTableContracts,
    ...chatTableContracts,
    ...accessTableContracts,
    ...approvalTableContracts,
    ...feedTableContracts,
    ...webformTableContracts,
    ...["calendar_booking_forms", "calendar_bookings", "calendar_booking_daily"].map((name) => ({
      name,
      privileges: ["SELECT", "INSERT", "UPDATE", "DELETE"] as const,
    })),
    ...cadenceTableContracts,
    ...journeyTableContracts,
    ...adsTableContracts,
    ...portalTableContracts,
    ...recordStoreTableContracts,
    ...automationTableContracts,
    ...customViewTableContracts,
    ...recentItemTableContracts,
    ...stickyNoteTableContracts,
    ...commandWindowTableContracts,
    ...canvasTableContracts,
    ...workQueueTableContracts,
    ...splitViewTableContracts,
    ...reportScheduleTableContracts,
    ...functionTableContracts,
    ...developerTableContracts,
    ...mcpTableContracts,
    ...signalTableContracts,
    ...forecastTableContracts,
    ...securityPolicyTableContracts,
    ...customActionTableContracts,
    ...webTabTableContracts,
    ...homePageTableContracts,
    ...teamspaceTableContracts,
    ...kioskTableContracts,
    ...uiComponentTableContracts,
    ...clientCodeTableContracts,
    ...wizardTableContracts,
    ...translationTableContracts,
    ...dataAdminTableContracts,
    ...transferTableContracts,
    ...complianceTableContracts,
    ...maskingTableContracts,
    ...motivatorTableContracts,
    ...sandboxTableContracts,
    ...partnerTableContracts,
    ...incentiveTableContracts,
    ...securityTableContracts,
    ...jobTableContracts,
    ...activityAutomationTableContracts,
    ...documentTableContracts,
    ...mailContentTableContracts,
    ...inventoryTemplateTableContracts,
    ...mailboxTableContracts,
    ...massMailTableContracts,
    ...macroTableContracts,
    ...calendarTableContracts,
  ];
  tables = [...installed.filter((base) => !tables.some((t) => t.name === base.name)), ...tables];
  const contracts = new Map(tables.map((table) => [table.name, table]));
  if (contracts.size !== tables.length || tables.some((table) => identityTables.has(table.name)))
    unsafe();
  const catalog = await client.query(`select c.oid, c.relname, c.relkind,
    pg_get_userbyid(c.relowner) as owner, c.relrowsecurity, c.relforcerowsecurity,
    a.attnum as tenant_column, a.attnotnull, a.atttypid = 'uuid'::regtype as uuid,
    exists(select 1 from pg_attribute i where i.attrelid=c.oid and i.attname='id' and not i.attisdropped) as has_id
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    left join pg_attribute a on a.attrelid=c.oid and a.attname='organization_id' and not a.attisdropped
    where n.nspname='public' and c.relkind in ('r','p','v','m','f')`);
  const facts = await catalogFacts(
    client,
    catalog.rows.map((table) => table.oid),
  );
  for (const table of catalog.rows) {
    const of = <Row>(rows: Map<number, Row[]>) => rows.get(table.oid) ?? [];
    const [access] = of(facts.access);
    if (!access) return unsafe();
    const contract = contracts.get(table.relname);
    // The migration level is read at every start (0258); names and file hashes, never written.
    if (!contract && table.relname === "crm_migrations") {
      if (access.writes) unsafe();
      continue;
    }
    if (!contract) {
      // Identity roots are explicitly classified; every new tenant table must be registered.
      if (table.tenant_column && !identityTables.has(table.relname)) unsafe();
      if (access.any) unsafe();
      continue;
    }
    contracts.delete(table.relname);
    if (
      table.relkind !== "r" ||
      table.owner !== "crm_owner" ||
      !table.relrowsecurity ||
      table.relforcerowsecurity ||
      !table.tenant_column ||
      !table.attnotnull ||
      !table.uuid
    )
      unsafe();
    const keys = of(facts.keys);
    if (
      !keys.some((key) => key.indisprimary) ||
      keys.some(
        (key) =>
          key.first !== table.tenant_column ||
          (key.indisprimary && table.has_id && key.columns.join(",") !== "organization_id,id"),
      )
    )
      unsafe();
    if (of(facts.foreignKeys).some((key) => key.first !== table.tenant_column || !key.target_first))
      unsafe();
    const policies = of(facts.policies);
    // Accept the canonical ADR policy only. Queue claim exceptions need their own reviewed guard.
    const canonical = (value: string | null) =>
      value?.replace(/\s|public\.|\(|\)/g, "") ===
      "organization_id=SELECTcurrent_org_idAScurrent_org_id";
    if (
      policies.length !== 1 ||
      policies.some(
        (policy) =>
          policy.polcmd !== "*" ||
          !policy.polpermissive ||
          !policy.app_only ||
          !canonical(policy.using_expression) ||
          !canonical(policy.check_expression),
      )
    )
      unsafe();
    const grants = of(facts.grants);
    if (
      grants.length !== TABLE_PRIVILEGES.length ||
      grants.some(
        (grant) =>
          grant.allowed !== contract.privileges.some((value) => value === grant.privilege) ||
          grant.auth_allowed ||
          grant.grantable,
      )
    )
      unsafe();
    if (
      of(facts.columnGrants).some(
        (grant) =>
          grant.auth_allowed ||
          grant.references_allowed ||
          (grant.select_allowed && !contract.privileges.includes("SELECT")) ||
          (grant.insert_allowed && !contract.privileges.includes("INSERT")) ||
          (grant.update_allowed && !contract.privileges.includes("UPDATE")),
      )
    )
      unsafe();
  }
  if (contracts.size) unsafe();
}

const transactionBrand: unique symbol = Symbol("OrgTransaction");
export type OrgTransaction = {
  readonly [transactionBrand]: true;
  query<Row extends pg.QueryResultRow = pg.QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<pg.QueryResult<Row>>;
};

/** The pool stays private to the composition root. Repositories receive only OrgTransaction. */
export async function createTenantDatabase(pool: pg.Pool, tables: readonly TableContract[]) {
  const startup = await pool.connect();
  try {
    await assertRuntimeCatalog(startup, tables);
  } finally {
    startup.release();
  }
  return {
    async withOrg<T>(ctx: { orgId: string }, work: (tx: OrgTransaction) => Promise<T>): Promise<T> {
      if (!ctx?.orgId || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(ctx.orgId)) {
        throw new Error("Authorized organization context required");
      }
      const client = await pool.connect();
      let active = false;
      let broken = false;
      try {
        await client.query("begin");
        await client.query("select set_config('app.org_id', $1, true)", [ctx.orgId]);
        active = true;
        const tx: OrgTransaction = {
          [transactionBrand]: true,
          async query<Row extends pg.QueryResultRow>(text: string, values?: unknown[]) {
            if (!active) throw new Error("Organization transaction is no longer active");
            return client.query<Row>(text, values);
          },
        };
        const result = await work(tx);
        active = false;
        const committed = await client.query("commit");
        if (committed.command !== "COMMIT") throw new Error("Organization transaction failed");
        return result;
      } catch (error) {
        active = false;
        try {
          await client.query("rollback");
        } catch {
          broken = true;
        }
        throw error;
      } finally {
        client.release(broken);
      }
    },
  };
}
