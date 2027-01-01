import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { expect, inject, it } from "vitest";
import { runMigrations } from "./migrate";
import { dropDatabase, withDatabase } from "./testing";

it("applies tenancy after auth and skips both on a second run", async () => {
  const adminUrl = inject("crmAdminUrl");
  const name = `crm_tenancy_${randomBytes(5).toString("hex")}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(`create database ${admin.escapeIdentifier(name)}`);
  } finally {
    await admin.end();
  }
  const url = withDatabase(adminUrl, name);
  try {
    const first = await runMigrations(url);
    expect(first.applied).toEqual([
      "0000_cultured_doorman.sql",
      "0001_military_patriot.sql",
      "0002_complex_exodus.sql",
      "0003_lying_union_jack.sql",
      "0004_tenant_context_foundation.sql",
      "0005_user_interface_language.sql",
      "0006_definition_stores.sql",
      "0007_chat.sql",
      "0008_access_control.sql",
      "0009_approvals_notifications.sql",
      "0010_feeds.sql",
      "0011_webforms.sql",
      "0012_cadences.sql",
      "0013_journeys.sql",
      "0014_ads.sql",
      "0015_portals.sql",
      "0016_record_store.sql",
      "0017_approvals_lifecycle.sql",
      "0018_report_features.sql",
      "0019_organization_time_zone.sql",
      "0021_former_member_authors.sql",
      "0022_jobs.sql",
      "0023_activity_automation.sql",
      "0024_documents.sql",
      "0025_email_templates_drafts.sql",
      "0026_automation_rules.sql",
      "0027_automation_timers.sql",
      "0028_webform_submission_review.sql",
      "0030_dashboards.sql",
      "0031_custom_view_user_state.sql",
      "0034_automation_jobs.sql",
      "0035_calendar_invitations.sql",
      "0036_calendar_preferences.sql",
      "0037_organization_company_details.sql",
      "0038_organization_address_verified.sql",
      "0040_report_relations.sql",
      "0042_recent_items.sql",
      "0043_report_schedules.sql",
      "0050_personal_settings.sql",
      "0051_mail_signatures.sql",
      "0052_business_hours.sql",
      "0060_inventory_modules.sql",
      "0061_report_charts.sql",
      "0063_audit_log.sql",
      "0064_login_history.sql",
      "0067_calendar_unavailability.sql",
      "0068_work_queue_welcome.sql",
      "0071_email_template_files.sql",
      "0073_work_queues.sql",
      "0075_record_files.sql",
      "0080_fiscal_year.sql",
      "0081_forecasts.sql",
      "0085_blueprint_runs.sql",
      "0090_services_appointments.sql",
      "0110_work_queue_layout.sql",
      "0111_split_views.sql",
      "0125_custom_links.sql",
      "0126_custom_buttons.sql",
      "0127_button_web_tabs.sql",
      "0128_button_functions_kiosks.sql",
      "0130_translations.sql",
      "0135_canvas.sql",
      "0140_wizards.sql",
      "0141_wizard_runs.sql",
      "0145_functions.sql",
      "0146_function_schedules.sql",
      "0150_web_tabs.sql",
      "0151_kiosks.sql",
      "0160_password_reset_links.sql",
      "0170_default_interface_language.sql",
      "0171_data_backups.sql",
      "0172_admin_tool_deletions.sql",
      "0180_variables.sql",
      "0181_queries.sql",
      "0182_connections.sql",
      "0183_api_usage.sql",
      "0185_client_scripts.sql",
      "0186_static_resources.sql",
      "0187_widgets.sql",
      "0188_web_tab_widgets.sql",
      "0190_home_pages.sql",
      "0191_teamspaces.sql",
      "0195_security_policies.sql",
      "0196_trusted_domains.sql",
      "0203_automation_actions.sql",
      "0204_connected_workflows.sql",
      "0205_circuits.sql",
      "0208_compliance.sql",
      "0209_compliance_erase.sql",
      "0210_compliance_names.sql",
      "0211_motivator.sql",
      "0213_signals.sql",
      "0218_territories.sql",
      "0219_forecast_territories.sql",
      "0223_ui_components.sql",
      "0224_record_store_commits.sql",
      "0230_transfer_history.sql",
      "0240_sandboxes.sql",
      "0241_configuration_transfers.sql",
      "0242_sandbox_standing.sql",
      "0250_mailboxes.sql",
      "0251_mail_after_removal.sql",
      "0255_import_refused_rows.sql",
      "0258_schema_level.sql",
      "0260_compliance_health.sql",
      "0261_motivator_channels.sql",
      "0265_projects.sql",
      "0270_incentives.sql",
      "0275_team_modules.sql",
      "0286_partner_modules.sql",
      "0287_partner_programs.sql",
      "0288_partner_portal.sql",
      "0289_registration_notice.sql",
      "0291_inventory_templates.sql",
      "0295_forecast_splits.sql",
      "0302_unsubscribe.sql",
      "0303_mass_mail.sql",
      "0304_mass_mail_periods.sql",
      "0306_mail_merge.sql",
      "0310_field_masking.sql",
      "0314_record_sharing.sql",
      "0318_macros.sql",
      "0321_sticky_notes.sql",
      "0322_command_window.sql",
      "0323_display_settings.sql",
      "0325_review_outcomes.sql",
      "0326_function_usage.sql",
      "0327_dashboard_filters.sql",
      "0328_reject_reasons.sql",
      "0329_people_hierarchy.sql",
      "0330_people_hierarchy_index.sql",
      "0331_webform_ab_tests.sql",
      "0332_webform_ab_notice.sql",
      "0333_partner_commissions.sql",
      "0336_installed_apps.sql",
      "0338_personal_names.sql",
      "0339_settings_parity.sql",
      "0340_saved_list_filters.sql",
      "0341_mail_of_more_records.sql",
      "0342_ready_dashboard.sql",
      "0343_remembered_choices.sql",
      "0344_merges_and_imports.sql",
      "0345_list_views_with_the_person.sql",
      "0346_dashboard_trash_home_lists_logo.sql",
      "0347_path_finder_for_all.sql",
      "0348_mcp_servers.sql",
      "0351_mcp_request_keys.sql",
      "0353_list_settings_with_the_person.sql",
      "0354_locked_ready_views.sql",
      "0355_shift_hours_holiday_lists.sql",
      "0356_function_reruns_address_access.sql",
      "0357_report_quick_view.sql",
      "0359_task_notices.sql",
      "0360_approval_rules.sql",
      "0363_calendar_booking.sql",
      "0364_kiosk_files_and_functions.sql",
      "0365_embedded_tools.sql",
      "0366_api_usage_notices.sql",
      "0367_path_finder_tracking.sql",
      "0368_canvas_form_print.sql",
      "0369_canvas_templates_home.sql",
      "0373_own_mcp_servers.sql",
      "0374_webform_modules.sql",
      "0375_activity_reminder_cleanup.sql",
      "0376_google_mailboxes.sql",
      "0377_organization_mail_senders.sql",
      "0378_mail_receive.sql",
      "0379_mail_address_candidates.sql",
      "0380_mail_sending.sql",
      "0381_mail_receive_skip_address.sql",
      "0382_activity_series_short_months.sql",
      "0383_member_roles_follow_profiles.sql",
      "0384_product_demand.sql",
    ]);
    expect(await runMigrations(url)).toEqual({ applied: [], skipped: first.applied });
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      const columns = await client.query<{
        table_name: string;
        column_name: string;
        data_type: string;
      }>(
        `select table_name, column_name, data_type from information_schema.columns
         where table_name in ('organizations', 'memberships', 'invitations')`,
      );
      for (const table of ["organizations", "memberships", "invitations"]) {
        expect(columns.rows).toContainEqual({
          table_name: table,
          column_name: "created_at",
          data_type: "timestamp with time zone",
        });
      }
      for (const table of ["memberships", "invitations"]) {
        expect(columns.rows).toContainEqual({
          table_name: table,
          column_name: "organization_id",
          data_type: "uuid",
        });
      }
    } finally {
      await client.end();
    }
  } finally {
    await dropDatabase(adminUrl, name);
  }
});

it("gives older organizations their ready e-mail template once, and no sandbox one", async () => {
  const adminUrl = inject("crmAdminUrl");
  const name = `crm_ready_${randomBytes(5).toString("hex")}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(`create database ${admin.escapeIdentifier(name)}`);
  } finally {
    await admin.end();
  }
  const url = withDatabase(adminUrl, name);
  try {
    await runMigrations(url);
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      await client.query(
        `insert into users (id, email, name) values ('00000000-0000-4000-8000-000000000001', 'a@example.test', 'A')`,
      );
      await client.query(`insert into organizations (id, name, slug, sandbox_of) values
        ('00000000-0000-4000-8000-00000000000a', 'Real', 'real', null),
        ('00000000-0000-4000-8000-00000000000b', 'Copy', 'copy', '00000000-0000-4000-8000-00000000000a')`);
      await client.query(`insert into memberships (organization_id, user_id, role)
        select id, '00000000-0000-4000-8000-000000000001', 'admin' from organizations`);
      const file = await readFile(
        new URL("../migrations/0338_personal_names.sql", import.meta.url),
        "utf8",
      );
      const insert = file.slice(file.indexOf("INSERT INTO"));
      for (let run = 0; run < 2; run++) await client.query(insert);
      const { rows } = await client.query(
        `select o.slug, t.name from email_templates t join organizations o on o.id = t.organization_id`,
      );
      expect(rows).toEqual([{ slug: "real", name: "Big Deal Alert" }]);
    } finally {
      await client.end();
    }
  } finally {
    await dropDatabase(adminUrl, name);
  }
});
