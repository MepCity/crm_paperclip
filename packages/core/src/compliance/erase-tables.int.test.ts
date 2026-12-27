import { closeDb, createDb, type Database } from "@crm/db";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ENVIRONMENT_TABLES, LEFT_OUT_TABLES, TABLE_KINDS } from "../configuration/kinds";

let db: Database;
beforeAll(() => {
  db = createDb(process.env.DATABASE_URL ?? "");
});
afterAll(() => closeDb(db));

const list = (names: string) => names.trim().split(/\s+/);

/** An erasure takes the person out of these, by itself or through the row they hang on. */
const ERASED = list(`
  activity_series approval_actions approval_requests audit_log automation_runs cadence_enrollments
  cadence_step_runs calendar_incoming_invitations calendar_invitation_states calendar_bookings chat_messages
  circuit_runs circuit_steps compliance_consents compliance_history compliance_links
  compliance_records compliance_requests content_blobs document_merges feed_comments feed_follows
  feed_likes feed_mentions feed_posts function_runs jobs journey_due_actions journey_instances
  journey_transition_runs kiosk_runs macro_run_records mail_attachments mail_bodies mail_body_images
  mail_draft_attachments mail_drafts mail_links mail_messages mail_outbox mass_mail_recipients
  notifications path_finder_conversion_keys path_finder_events path_finder_trails path_finder_visits
  portal_auth_events portal_identities portal_sessions portal_tokens
  public_endpoint_keys recent_items record_attributions record_files record_store_entries signals sticky_notes
  transfer_exports transfer_imports webform_submissions wizard_drafts wizard_submissions
`);
/** These hold members, counts, times and ids that lead nowhere once the record is gone. */
const NOBODY = list(`
  access_versions activity_occurrences activity_reminders ad_campaigns ad_groups ad_items
  ad_keywords admin_tool_deletions api_usage approval_request_approvers assignment_turns
  calendar_preferences calendar_processed_messages calendar_unavailability calendar_booking_daily
  command_shortcuts command_window_state chat_conversations chat_members chat_presence chat_stars chat_thread_reads
  configuration_transfers custom_view_user_state dashboard_user_state data_backup_log
  data_backup_schedules deleted_dashboard_components deleted_function_runs document_shares email_template_favorites forecast_targets home_page_users
  incentive_commissions incentive_entries incentive_history incentive_payments
  inventory_template_favorites invitations login_history macro_runs mail_credentials mail_mailboxes
  mail_receive_skips mail_sync_states mail_threads mass_mail_days mass_mails member_access memberships
  mcp_call_logs mcp_grants mcp_request_keys mcp_tokens motivator_results partner_company_merges partner_memberships password_reset_links public_rate_limits
  path_finder_daily path_finder_versions record_store_commits record_store_heads report_schedule_runs report_user_state
  sandbox_baseline sandbox_deployments sandbox_users sandboxes signal_preferences
  split_view_defaults teamspace_users webform_ab_visitors webform_daily_stats
  work_queue_preferences
`);
/** What stays although it can name the person; ADR 0042 says why. */
const STAYS = list(`
  compliance_erasures connected_records data_backups document_nodes document_versions forecasts
  incentive_decisions mail_opt_outs partner_membership_events
`);

it("knows for every table of an organization what an erasure does to it", async () => {
  const { rows } = await db.$client.query<{ name: string }>(
    `SELECT DISTINCT c.table_name AS name FROM information_schema.columns c
     JOIN information_schema.tables t USING (table_schema, table_name)
     WHERE c.table_schema = 'public' AND c.column_name = 'organization_id'
       AND t.table_type = 'BASE TABLE' ORDER BY 1`,
  );
  const settings = [
    ...TABLE_KINDS.flatMap(({ table, children }) => [
      table,
      ...(children ?? []).map((child) => child.table),
    ]),
    ...ENVIRONMENT_TABLES,
    ...LEFT_OUT_TABLES,
  ];
  const known = [...settings, ...ERASED, ...NOBODY, ...STAYS];
  // A new table that can hold a person belongs into `erase.ts` first and into ERASED then.
  expect(rows.map(({ name }) => name).filter((name) => !known.includes(name))).toEqual([]);
  const all = new Set(rows.map(({ name }) => name));
  expect([...ERASED, ...NOBODY, ...STAYS].filter((name) => !all.has(name))).toEqual([]);
  const own = [...ERASED, ...NOBODY, ...STAYS];
  expect(own.filter((name, index) => own.indexOf(name) !== index)).toEqual([]);
});
