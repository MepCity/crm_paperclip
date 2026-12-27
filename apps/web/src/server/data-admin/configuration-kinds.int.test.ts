import { randomUUID } from "node:crypto";
import { requireOrgContext } from "@crm/core";
import {
  ENVIRONMENT_TABLES,
  LEFT_OUT_TABLES,
  TABLE_KINDS,
  type TableKind,
} from "@crm/core/configuration/kinds";
import {
  createTransferKey,
  receiveConfiguration,
  sendConfiguration,
  transferOverview,
} from "@crm/core/copy-customization";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { createSandbox, deleteSandbox, deployChanges, sandboxChanges } from "@crm/core/sandbox";
import { createTestOrganization } from "@crm/core/testing";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

let db: Database;
let admin: Database;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  admin = createDb(url.toString());
  url.username = "crm_app";
  url.password = "test-runtime";
  vi.stubEnv("CRM_DATABASE_URL", url.toString());
  db = createDb(url.toString());
  const repository = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => repository,
      demoRecords: false,
      firstUser: async (ctx) => ctx.userId,
    }),
  );
});
afterAll(async () => {
  installRecordPersistence(undefined);
  vi.unstubAllEnvs();
  if (db) await closeDb(db);
  if (admin) await closeDb(admin);
});

/** Tables that hold what people entered or what happened, not how the application is set up. */
const DATA_TABLES = `
  access_versions activity_occurrences activity_reminders activity_series ad_campaigns ad_groups
  ad_items ad_keywords admin_tool_deletions api_usage approval_actions
  approval_request_approvers approval_requests assignment_turns audit_log automation_runs
  cadence_enrollments cadence_step_runs calendar_booking_daily calendar_bookings
  calendar_incoming_invitations calendar_invitation_states
  command_shortcuts command_window_state calendar_preferences calendar_processed_messages calendar_unavailability chat_conversations
  chat_members chat_messages chat_presence chat_stars chat_thread_reads circuit_runs
  circuit_steps compliance_consents compliance_erasures compliance_history compliance_links
  compliance_records compliance_requests configuration_transfers connected_records content_blobs custom_view_user_state
  dashboard_user_state data_backup_log data_backup_schedules data_backups deleted_dashboard_components deleted_function_runs document_merges document_nodes
  document_shares document_versions email_template_favorites feed_comments feed_follows
  feed_likes feed_mentions feed_posts forecast_targets forecasts function_runs home_page_users
  incentive_commissions incentive_decisions incentive_entries incentive_history incentive_payments
  inventory_template_favorites
  invitations jobs journey_due_actions journey_instances journey_transition_runs kiosk_runs
  login_history macro_run_records macro_runs mass_mail_days mass_mail_recipients mass_mails mail_opt_outs mail_attachments mail_bodies mail_body_images mail_credentials mail_links
  mail_mailboxes mail_messages mail_outbox mail_receive_skips mail_sync_states mail_threads mail_draft_attachments mail_drafts mcp_call_logs mcp_grants mcp_request_keys mcp_tokens member_access memberships motivator_results
  notifications path_finder_conversion_keys path_finder_daily path_finder_events path_finder_trails
  path_finder_versions path_finder_visits partner_company_merges partner_membership_events partner_memberships password_reset_links portal_auth_events portal_identities portal_sessions
  portal_tokens public_endpoint_keys public_rate_limits recent_items record_attributions
  record_files record_store_commits record_store_entries record_store_heads report_schedule_runs
  report_user_state sandbox_baseline sandbox_deployments sandbox_users sandboxes
  signal_preferences signals split_view_defaults sticky_notes teamspace_users transfer_exports
  transfer_imports webform_ab_visitors webform_daily_stats webform_submissions wizard_drafts
  wizard_submissions
  work_queue_preferences
`
  .trim()
  .split(/\s+/);

const tablesOf = (kind: TableKind) => [kind.table, ...(kind.children ?? []).map((c) => c.table)];

it("knows every table of an organization as configuration or as data", async () => {
  const { rows } = await admin.$client.query<{ name: string }>(
    `SELECT DISTINCT c.table_name AS name FROM information_schema.columns c
     JOIN information_schema.tables t USING (table_schema, table_name)
     WHERE c.table_schema = 'public' AND c.column_name = 'organization_id'
       AND t.table_type = 'BASE TABLE' ORDER BY 1`,
  );
  const known = [
    ...TABLE_KINDS.flatMap(tablesOf),
    ...ENVIRONMENT_TABLES,
    ...LEFT_OUT_TABLES,
    ...DATA_TABLES,
  ];
  // A new table belongs into `configuration/kinds.ts`, or into the list above when it holds data.
  expect(rows.map(({ name }) => name).filter((name) => !known.includes(name))).toEqual([]);
  expect(known.filter((name) => !rows.some((row) => row.name === name))).toEqual([]);
  expect(new Set(known).size).toBe(known.length);
});

type Row = Record<string, unknown>;
const ids = new Map<string, string>();
const idOf = (table: string) => {
  if (table === "api_usage_notice_settings") return "API";
  const id = ids.get(table) ?? randomUUID();
  ids.set(table, id);
  return id;
};
/** What a table needs beyond the values every column of its type gets. */
const special = (userId: string): Record<string, Row> => ({
  access_profiles: { kind: "custom", permissions: null },
  access_field_permissions: { access: "hidden", field_api_name: "Phone" },
  access_roles: { parent_role_id: null },
  access_group_members: { member_kind: "user", member_id: userId },
  access_sharing_rules: {
    source_kind: "group",
    source_id: idOf("access_groups"),
    target_kind: "group",
    target_id: idOf("access_groups"),
    level: "read",
  },
  variables: {
    group_id: idOf("variable_groups"),
    type: "text",
    value: "Shown",
    in_templates: true,
  },
  functions: { category: "standalone" },
  api_usage_notice_settings: { enabled: true, thresholds: [70, 95] },
  api_usage_notice_recipients: { user_id: userId },
  client_scripts: { page: "create", event: "load", field: null },
  widgets: { type: "home", module: null },
  widget_versions: { hosting: "internal" },
  ui_component_places: { kind: "record", target: "Leads" },
  kiosk_places: { kind: "home", target: "" },
  web_tabs: { folder: "root", widget_id: idOf("widgets") },
  circuits: { owner_id: userId },
  automation_actions: { kind: "webhook", config: { kind: "webhook", url: "https://a.example/x" } },
  email_templates: {
    status: "active",
    visibility: "shared",
    folder_id: idOf("email_template_folders"),
    created_by: userId,
    modified_by: userId,
  },
  email_template_folders: { created_by: userId },
  email_template_shares: { user_id: userId },
  inventory_templates: {
    visibility: "shared",
    folder_id: idOf("inventory_template_folders"),
    created_by: userId,
  },
  inventory_template_shares: { user_id: userId },
  approval_processes: {
    trigger: "create",
    kind: "approval",
    description: "Two approval routes",
    steps: [{ name: "Owner", approvers: { kind: "record_owner", refs: [] }, rule: "any" }],
    rules: [
      {
        id: idOf("approval_rule_one"),
        criteria: {
          kind: "criteria",
          criteria: { field: "Company", comparator: "equal", value: "Example" },
        },
        steps: [{ name: "Owner", approvers: { kind: "record_owner", refs: [] }, rule: "any" }],
        flow: "sequential",
        approverEdit: { kind: "off" },
        editRejected: true,
        rejectionScope: "all",
        onApprove: [{ kind: "saved", actionId: idOf("automation_actions") }],
        onReject: [],
      },
      {
        id: idOf("approval_rule_two"),
        criteria: { kind: "all_records" },
        steps: [
          { name: "Manager", approvers: { kind: "record_owner_manager", refs: [] }, rule: "any" },
        ],
        flow: "sequential",
        approverEdit: { kind: "fields", fields: ["Description"] },
        editRejected: false,
        rejectionScope: "current",
        onApprove: [],
        onReject: [],
      },
    ],
  },
  custom_buttons: {
    action: "function",
    url: "",
    place: "list",
    function_id: idOf("functions"),
    profile_ids: [idOf("access_profiles")],
  },
  custom_links: { profile_ids: [idOf("access_profiles")] },
  wizard_defaults: { profile_id: idOf("access_profiles") },
  canvas_designs: { kind: "list", list_style: "tile" },
  canvas_assignments: { profile_id: idOf("access_profiles") },
  dashboards: { access: "everyone" },
});
const LISTS = /^(components|items|steps|columns|branches|entries)$/;

/** One row in every table, written past the services: this is about the copy, not about them. */
async function fill(orgId: string, userId: string): Promise<void> {
  const { rows: columns } = await admin.$client.query<{
    table: string;
    name: string;
    type: string;
    needed: boolean;
  }>(
    `SELECT table_name AS "table", column_name AS name, data_type AS type,
       is_nullable = 'NO' AND column_default IS NULL AS needed
     FROM information_schema.columns WHERE table_schema = 'public'`,
  );
  const more = special(userId);
  for (const kind of TABLE_KINDS)
    for (const table of tablesOf(kind)) {
      const child = kind.children?.find((one) => one.table === table);
      const row: Row = { ...more[table], organization_id: orgId };
      for (const { name, type, needed } of columns.filter((column) => column.table === table)) {
        if (name in row) continue;
        if (name === "id") row.id = idOf(table);
        else if (child && name === child.parent) row[name] = idOf(kind.table);
        else if (name === "module" && needed) row[name] = "Leads";
        else if (name === "created_by" || name === "updated_by") row[name] = userId;
        else if (name === "published" || (name === "version" && !needed))
          row[name] = name === "version" ? 1 : { made: table };
        else if (!needed) continue;
        else if (type === "integer") row[name] = 1;
        else if (type === "boolean") row[name] = true;
        else if (type === "bytea") row[name] = "\\x6162";
        else if (type === "jsonb") row[name] = LISTS.test(name) ? [] : { made: table };
        else if (name === "level") row[name] = "private";
        else if (type === "uuid") row[name] = userId;
        else row[name] = `x${table.replaceAll("_", "")}`;
      }
      if (table === "access_profiles")
        row.permissions = (
          await admin.$client.query(
            "SELECT permissions FROM access_profiles WHERE organization_id = $1 AND kind = 'standard'",
            [orgId],
          )
        ).rows[0].permissions;
      if (table === "access_module_defaults") row.module = "Elsewhere";
      if (table === "access_roles")
        row.parent_role_id = (
          await admin.$client.query(
            "SELECT id FROM access_roles WHERE organization_id = $1 AND parent_role_id IS NULL",
            [orgId],
          )
        ).rows[0].id;
      const names = Object.keys(row);
      await admin.$client
        .query(
          `INSERT INTO ${table} (${names.map((name) => `"${name}"`).join(", ")})
           SELECT ${names.map((name) => `"${name}"`).join(", ")}
           FROM jsonb_populate_record(NULL::${table}, $1::jsonb)`,
          [JSON.stringify(row)],
        )
        .catch((error) => {
          throw new Error(`${table}: ${error.message}`);
        });
    }
}

const content = async (orgId: string, table: string) =>
  (
    await admin.$client.query(
      `SELECT to_jsonb(t) - 'organization_id' AS row FROM ${table} t
       WHERE organization_id = $1 ORDER BY to_jsonb(t) - 'organization_id'`,
      [orgId],
    )
  ).rows.map(({ row }) => row as Row);

it("copies one item of every kind and deploys each of them", async () => {
  const { ctx, admin: person } = await createTestOrganization();
  await fill(ctx.orgId, ctx.userId);
  const make = (address: string) =>
    createSandbox(ctx, {
      name: address,
      description: "",
      address,
      kind: "configuration",
      pages: null,
      modules: [],
      recordLimit: 100,
      userIds: [ctx.userId],
    });
  const sandbox = await make("kinds");
  const inside = await requireOrgContext(person.headers, sandbox.slug);
  for (const table of TABLE_KINDS.flatMap(tablesOf)) {
    const [copy, original] = [await content(inside.orgId, table), await content(ctx.orgId, table)];
    expect(copy.length, table).toBe(original.length);
    expect(copy.map(({ id }) => id).sort(), table).toEqual(original.map(({ id }) => id).sort());
  }
  expect((await sandboxChanges(ctx, sandbox.id)).changes).toEqual([]);

  // Everything goes in the sandbox; production loses it with one deployment.
  const mine = [...TABLE_KINDS].reverse();
  for (const kind of mine)
    for (const child of [...(kind.children ?? [])].reverse())
      await admin.$client.query(
        `DELETE FROM ${child.table} WHERE organization_id = $1 AND ${child.parent}::text = $2`,
        [inside.orgId, idOf(kind.table)],
      );
  for (const kind of mine)
    await admin.$client.query(
      `DELETE FROM ${kind.table} WHERE organization_id = $1 AND ${
        kind.primaryKey[0] === "id" ? "id::text = $2" : "module = 'Elsewhere' AND $2 <> ''"
      }`,
      [inside.orgId, idOf(kind.table)],
    );
  const deploy = async () => {
    const { changes } = await sandboxChanges(ctx, sandbox.id);
    expect(changes.flatMap(({ obstacles }) => obstacles)).toEqual([]);
    await deployChanges(ctx, sandbox.id, {
      changes: changes.map(({ id, state }) => ({ id, state })),
      overwrite: false,
      note: "",
    });
    expect((await sandboxChanges(ctx, sandbox.id)).changes).toEqual([]);
    return changes;
  };
  const before = new Map<string, Row[]>();
  for (const table of TABLE_KINDS.flatMap(tablesOf))
    before.set(table, await content(ctx.orgId, table));
  const removed = await deploy();
  expect(new Set(removed.map(({ kind }) => kind))).toEqual(
    new Set(TABLE_KINDS.map(({ kind }) => kind)),
  );
  expect(removed.every(({ action }) => action === "removed")).toBe(true);

  // And they come back, each written as something new.
  await fill(inside.orgId, ctx.userId);
  const added = await deploy();
  expect(added).toHaveLength(removed.length);
  expect(added.every(({ action }) => action === "added")).toBe(true);
  for (const table of TABLE_KINDS.flatMap(tablesOf))
    expect((await content(ctx.orgId, table)).length, table).toBe(before.get(table)?.length);

  // The copy goes without a trace, and production stays as it is.
  await deleteSandbox(ctx, sandbox.id, async () => {});
  const { rows: tables } = await admin.$client.query<{ name: string }>(
    `SELECT table_name AS name FROM information_schema.columns
     WHERE table_schema = 'public' AND column_name = 'organization_id'`,
  );
  for (const { name } of tables) expect(await content(inside.orgId, name), name).toEqual([]);
  for (const table of TABLE_KINDS.flatMap(tablesOf))
    expect((await content(ctx.orgId, table)).length, table).toBe(before.get(table)?.length);
});

it("takes one item of every kind over to another organization", async () => {
  const source = await createTestOrganization();
  const target = await createTestOrganization();
  ids.clear();
  await fill(source.ctx.orgId, source.ctx.userId);
  await sendConfiguration(source.ctx, (await createTransferKey(target.ctx)).key);
  const { incoming } = await transferOverview(target.ctx);
  expect(incoming?.source?.preview.leftOut).toEqual([]);
  await receiveConfiguration(target.ctx, incoming?.source?.sentAt ?? "");
  for (const table of TABLE_KINDS.flatMap(tablesOf)) {
    const arrived = await content(target.ctx.orgId, table);
    expect(arrived.length, table).toBe((await content(source.ctx.orgId, table)).length);
    // Nobody of the source is named anywhere.
    expect(JSON.stringify(arrived), table).not.toContain(source.ctx.userId);
  }
});

it("copies a template with its linked form and a shared Canvas home through an export key", async () => {
  const source = (await createTestOrganization()).ctx;
  const target = (await createTestOrganization()).ctx;
  const [template, view, home] = [randomUUID(), randomUUID(), randomUUID()];
  const definition = JSON.stringify({
    version: 1,
    page: { gap: 8, maxWidth: null },
    root: [],
    nodes: {},
    rules: [],
  });
  await admin.$client.query(
    `INSERT INTO canvas_designs (organization_id, id, kind, module, layout_id, name,
        definition, template_id, home_subjects)
     VALUES ($1, $2, 'templates', 'Leads', 'Leads:layout:default', 'Form template', $5, NULL, '[]'),
            ($1, $3, 'form', 'Contacts', 'Contacts:layout:default', 'Form template', $5, $2, '[]'),
            ($1, $4, 'home', 'Home', NULL, 'Home design', $5, NULL, $6)`,
    [
      source.orgId,
      template,
      view,
      home,
      definition,
      JSON.stringify([{ kind: "user", id: source.userId }]),
    ],
  );
  await admin.$client.query(
    `INSERT INTO canvas_template_views (organization_id, template_id, id, module, layout_id, saved)
     VALUES ($1, $2, $3, 'Contacts', 'Contacts:layout:default', true)`,
    [source.orgId, template, view],
  );
  await sendConfiguration(source, (await createTransferKey(target)).key);
  const { incoming } = await transferOverview(target);
  await receiveConfiguration(target, incoming?.source?.sentAt ?? "");
  expect(await content(target.orgId, "canvas_template_views")).toEqual(
    await content(source.orgId, "canvas_template_views"),
  );
  const designs = await content(target.orgId, "canvas_designs");
  expect(designs.find(({ id }) => id === view)).toMatchObject({
    kind: "form",
    template_id: template,
  });
  expect(designs.find(({ id }) => id === home)).toMatchObject({ kind: "home" });
  expect(JSON.stringify(designs)).not.toContain(source.userId);
});
