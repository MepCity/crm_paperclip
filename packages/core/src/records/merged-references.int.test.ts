import { closeDb, createDb, type Database } from "@crm/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ENVIRONMENT_TABLES, LEFT_OUT_TABLES, TABLE_KINDS } from "../configuration/kinds";
import type { Transaction } from "../tenancy/types";
import type { FieldDefinition } from "./contract";
import { withMergedReferences } from "./fixture/merge-transfer";
import { fixtureModules } from "./fixture/registry";
import { MERGED_ENTRIES, MERGED_TABLES, moveMergedReferences } from "./merged-references";
import { ENTRY_KINDS } from "./persistence/state";

let db: Database;
beforeAll(() => {
  db = createDb(process.env.DATABASE_URL ?? "");
});
afterAll(() => closeDb(db));

const list = (names: string) => names.trim().split(/\s+/);

/** Tables of an organization in which nothing names a single record. */
const NO_RECORD = list(`
  access_versions ad_campaigns ad_groups ad_items ad_keywords admin_tool_deletions api_usage
  approval_request_approvers assignment_turns calendar_incoming_invitations
  calendar_booking_daily calendar_invitation_states calendar_preferences calendar_processed_messages
  calendar_unavailability chat_conversations chat_members chat_messages
  chat_presence chat_stars chat_thread_reads circuit_runs circuit_steps command_shortcuts
  command_window_state compliance_erasures configuration_transfers
  content_blobs custom_view_user_state dashboard_user_state data_backup_log data_backup_schedules
  data_backups deleted_dashboard_components deleted_function_runs document_nodes document_shares document_versions
  email_template_favorites feed_mentions forecast_targets home_page_users incentive_decisions
  incentive_entries incentive_payments inventory_template_favorites invitations
  journey_due_actions journey_transition_runs login_history macro_runs mail_attachments mail_bodies
  mail_body_images mail_credentials mail_draft_attachments mail_mailboxes mail_messages
  mail_opt_outs mail_receive_skips mail_sync_states mail_threads mass_mail_days mass_mails member_access
  mcp_call_logs mcp_grants mcp_tokens memberships motivator_results password_reset_links portal_auth_events portal_sessions
  path_finder_daily path_finder_trails path_finder_versions
  portal_tokens public_endpoint_keys public_rate_limits record_files record_store_commits
  record_store_heads report_schedule_runs report_user_state sandbox_baseline sandbox_deployments
  sandbox_users sandboxes signal_preferences split_view_defaults sticky_notes teamspace_users
  webform_ab_visitors webform_daily_stats work_queue_preferences
`);
/** `MERGED_ENTRIES` speaks about its rows. */
const STORE = ["record_store_entries"];
/** Entries of the store that say how the organization works. */
const SETUP_ENTRIES = list(`
  abm abm_segment blueprint booking counters cpq_rule currency customization deal_team_left
  deal_team_settings global_set kanban locking made_module preferred_deal_team scoring_rule
  segmentation sequence tag tax territory territory_run territory_settings threshold unit_mark view
`);

describe("what names a merged record", () => {
  it("is decided for every table of an organization", async () => {
    const { rows } = await db.$client.query<{ name: string; columns: string[] }>(
      `SELECT c.table_name AS name, array_agg(c.column_name::text) AS columns
       FROM information_schema.columns c JOIN information_schema.tables t
         USING (table_schema, table_name)
       WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
       GROUP BY 1 HAVING bool_or(c.column_name = 'organization_id') ORDER BY 1`,
    );
    const settings = [
      ...TABLE_KINDS.flatMap(({ table, children }) => [
        table,
        ...(children ?? []).map((child) => child.table),
      ]),
      ...ENVIRONMENT_TABLES,
      ...LEFT_OUT_TABLES,
    ];
    const decided = Object.keys(MERGED_TABLES);
    const without = [...NO_RECORD, ...STORE, ...settings].filter((name) => !decided.includes(name));
    // A new table that names records: decide in `merged-references.ts`. Any other: NO_RECORD.
    const names = rows.map(({ name }) => name);
    expect(names.filter((name) => ![...decided, ...without].includes(name))).toEqual([]);
    expect([...decided, ...NO_RECORD].filter((name) => !names.includes(name))).toEqual([]);
    expect(NO_RECORD.filter((name) => decided.includes(name))).toEqual([]);
    // Nor may a table of the second list get such a column later.
    const telling = /(^|_)record_id|^target_module$|^cause_id$|^company_id$/;
    expect(
      rows
        .filter(
          ({ name, columns }) => without.includes(name) && columns.some((c) => telling.test(c)),
        )
        .map(({ name }) => name),
    ).toEqual([]);
  });

  it("is decided for every kind of entry in the record store", () => {
    expect([...Object.keys(MERGED_ENTRIES), ...SETUP_ENTRIES].sort()).toEqual(
      [...ENTRY_KINDS].sort(),
    );
  });

  // Of these the guests of a meeting (`mergedGuests`) and the lines of a document (`mergedRows`)
  // name records that can be merged; no page merges tasks. Comments are put together.
  it("is a link the merge can follow, or a value somebody has looked at", () => {
    /** Plain values and links of the kinds that every merge follows. */
    const known = new Set(
      list(`ALARM RRULE autonumber bigint boolean currency date datetime double email integer lookup
        multi_module_lookup multireminder multiselectlookup multiselectpicklist ownerlookup percent
        phone picklist profileimage subform text textarea website`),
    );
    const odd = (field: FieldDefinition) => !known.has(field.dataType) || field.acceptsJsonArray;
    const found = Object.entries(fixtureModules).flatMap(([module, { metadata }]) =>
      metadata.fields
        .filter((field) => odd(field) && !["Tag", "Tax", "Header_Tax"].includes(field.apiName))
        .map((field) => `${module}.${field.apiName}`),
    );
    expect(found.sort()).toEqual(
      list(`
        Appointments__s.Remind_At Appointments__s.Reschedule_History Cases.Comments
        Events.Participants Events.Remind_At Events.Remind_Participants Invoices.Header_Tax_Rates
        Invoices.Invoiced_Items Price_Books.Pricing_Details Project_Templates.Milestones Project_Templates.Tasks Projects.Members
        Purchase_Orders.Header_Tax_Rates Purchase_Orders.Purchase_Items Quotes.Header_Tax_Rates
        Quotes.Quoted_Items Sales_Orders.Header_Tax_Rates Sales_Orders.Ordered_Items
        Services__s.Available_Weekdays Services__s.Members Solutions.Comments Tasks.Depends_On__s
      `),
    );
  });
});

/** Rows without the rest of their world: the test is about whom they belong to. */
async function inEmptyWorld(work: (tx: Transaction, orgId: string) => Promise<void>) {
  const orgId = crypto.randomUUID();
  const done = new Error("done");
  await db
    .transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      await work(tx, orgId);
      throw done;
    })
    .catch((error) => {
      if (error !== done) throw error;
    });
}

describe("moveMergedReferences", () => {
  const uuid = () => crypto.randomUUID();
  const setup = async (tx: Transaction, orgId: string) => {
    const add = async (table: string, row: Record<string, unknown>) => {
      const all = Object.entries({ organization_id: orgId, ...row });
      await tx.execute(sql`INSERT INTO ${sql.identifier(table)}
        (${sql.join(
          all.map(([name]) => sql.identifier(name)),
          sql`, `,
        )})
        VALUES (${sql.join(
          all.map(([, value]) => sql`${value}`),
          sql`, `,
        )})`);
    };
    const merge = async (merged = ["one", "two"], module = "Contacts") => {
      // With the rights and the row security of the application.
      await tx.execute(sql`SELECT set_config('app.org_id', ${orgId}, true)`);
      await tx.execute(sql`SET LOCAL ROLE crm_app`);
      await moveMergedReferences(tx, { orgId, userId: "someone", module, id: "master", merged });
      await tx.execute(sql`RESET ROLE`);
    };
    const rows = async (table: string, columns: string, order = columns) =>
      (
        await tx.execute(sql`SELECT ${sql.raw(columns)} FROM ${sql.identifier(table)}
          WHERE organization_id = ${orgId} ORDER BY ${sql.raw(order)}`)
      ).rows.map((row) => Object.values(row).join(" "));
    return { add, merge, rows };
  };

  it("moves what belongs to a record, told twice as well, and nothing of others", () =>
    inEmptyWorld(async (tx, orgId) => {
      const { add, merge, rows } = await setup(tx, orgId);
      const user = uuid();
      for (const record_id of ["one", "two", "other"]) {
        const own = { record_module: "Contacts", record_id };
        await add("feed_posts", { ...own, author_user_id: user, body: "Text" });
        await add("feed_likes", {
          ...{ ...own, target_kind: "post", target_id: record_id, user_id: user },
        });
        await add("feed_likes", {
          ...{ ...own, target_kind: "history_event", target_id: record_id, user_id: user },
        });
        await add("webform_submissions", {
          ...own,
          ...{ form_id: uuid(), version_id: uuid(), location: "x", outcome: "accepted" },
          client_hash: "x",
        });
        await add("mail_drafts", { ...own, id: uuid(), owner_user_id: user });
        await add("mail_outbox", {
          ...{
            ...own,
            id: record_id,
            mailbox_id: "box",
            message_id: record_id,
            status: "queued",
            attempts: 0,
          },
        });
        await add("signals", {
          ...own,
          ...{ source: "test", dedupe_key: record_id, cause_module: "Contacts" },
          cause_id: record_id,
        });
        await add("compliance_history", {
          ...{ module: "Contacts", record_id, kind: "basis", detail: "{}" },
        });
      }
      // The same id in another module is another record.
      await add("feed_posts", {
        ...{ record_module: "Leads", record_id: "one", author_user_id: user, body: "Text" },
      });
      await merge();
      await merge();
      const moved = ["master", "master", "other"];
      expect(await rows("feed_posts", "record_module, record_id")).toEqual([
        ...moved.map((id) => `Contacts ${id}`),
        "Leads one",
      ]);
      expect(await rows("feed_likes", "target_kind, target_id, record_id")).toEqual([
        "history_event one one",
        "history_event other other",
        "history_event two two",
        "post one master",
        "post other other",
        "post two master",
      ]);
      expect(await rows("webform_submissions", "record_id")).toEqual(moved);
      expect(await rows("mail_drafts", "record_id")).toEqual(moved);
      expect(await rows("mail_outbox", "record_id")).toEqual(moved);
      expect(await rows("signals", "record_id, cause_id")).toEqual(
        moved.map((id) => `${id} ${id}`),
      );
      expect(await rows("compliance_history", "record_id")).toEqual(moved);
    }));

  it("takes a place only once", () =>
    inEmptyWorld(async (tx, orgId) => {
      const { add, merge, rows } = await setup(tx, orgId);
      const [first, second, third] = [uuid(), uuid(), uuid()].sort() as [string, string, string];
      const own = (record_id: string) => ({ record_module: "Contacts", record_id });
      const enrol = (record_id: string, cadence_id: string, state: string) =>
        add("cadence_enrollments", {
          ...{ ...own(record_id), cadence_id, state, version_id: uuid(), enrolled_by: uuid() },
        });
      // Under way with the master already; with both merged ones; and over.
      await enrol("master", first, "active");
      await enrol("one", first, "paused");
      await enrol("one", second, "active");
      await enrol("two", second, "active");
      await enrol("two", first, "completed");
      const travel = (record_id: string, journey_id: string) =>
        add("journey_instances", {
          ...{ ...own(record_id), journey_id, version_id: uuid(), current_state_id: "a" },
        });
      await travel("master", first);
      await travel("one", first);
      await travel("two", second);
      const follow = (user_id: string, target_id: string) =>
        add("feed_follows", {
          ...{ user_id, target_kind: "record", target_module: "Contacts", target_id },
        });
      await follow(first, "master");
      await follow(first, "one");
      await follow(second, "one");
      await follow(second, "two");
      const login = (record_id: string) =>
        add("portal_identities", {
          ...{ ...own(record_id), portal_id: uuid(), user_type_id: uuid(), created_by: uuid() },
          email: `${record_id}@example.test`,
        });
      await login("one");
      await login("two");
      for (const id of ["one", "one", "two"])
        await add("record_attributions", { ...own(id), source: "webform", utm_term: id });
      const take = (record_id: string, workflow_id: string) =>
        add("connected_records", { module: "Contacts", record_id, workflow_id, group_id: uuid() });
      await take("master", first);
      await take("one", first);
      await take("one", third);
      const wish = (record_id: string, type: string) =>
        add("compliance_requests", { module: "Contacts", record_id, type, via: "manual" });
      await wish("master", "export");
      await wish("one", "export");
      await wish("two", "access");
      await add("compliance_records", {
        ...{ module: "Contacts", record_id: "two", basis: "contract", updated_by: "x" },
      });

      await merge();
      await merge();
      const at = (id: string) => (text: string) => text.replaceAll(id, id === first ? "1" : "2");
      const named = (texts: string[]) =>
        texts.map((text) => at(second)(at(first)(text)).replaceAll(third, "3")).sort();
      expect(named(await rows("cadence_enrollments", "record_id, cadence_id, state"))).toEqual([
        "master 1 active",
        "master 1 completed",
        "master 2 active",
        "one 1 paused",
        "two 2 active",
      ]);
      expect(named(await rows("journey_instances", "record_id, journey_id"))).toEqual([
        "master 1",
        "master 2",
        "one 1",
      ]);
      expect(named(await rows("feed_follows", "target_id, user_id"))).toEqual([
        "master 1",
        "master 2",
        "one 1",
        "two 2",
      ]);
      expect(await rows("portal_identities", "record_id, email")).toEqual([
        "master one@example.test",
        "two two@example.test",
      ]);
      expect(await rows("record_attributions", "record_id, utm_term")).toEqual([
        "master one",
        "master one",
        "two two",
      ]);
      expect(named(await rows("connected_records", "record_id, workflow_id"))).toEqual([
        "master 1",
        "master 3",
        "one 1",
        "one 3",
      ]);
      expect(await rows("compliance_requests", "record_id, type, status")).toEqual([
        "master access open",
        "master export closed",
        "master export open",
      ]);
      expect(await rows("compliance_records", "record_id, basis")).toEqual(["master contract"]);
    }));

  it("follows drafts, mailings, forms under way and what a repetition will make", () =>
    inEmptyWorld(async (tx, orgId) => {
      const { add, merge, rows } = await setup(tx, orgId);
      const [wizard, other, mailing] = [uuid(), uuid(), uuid()];
      for (const [id, module] of [
        [wizard, "Contacts"],
        [other, "Leads"],
      ] as const) {
        await add("wizards", {
          ...{ id, module, name: id, definition: "{}", layout_id: "l" },
          ...{ created_by: uuid(), updated_by: uuid() },
        });
        await add("wizard_drafts", {
          ...{ id: uuid(), wizard_id: id, user_id: uuid(), record_id: "one", screen_id: "s" },
          form_values: "{}",
        });
      }
      for (const status of ["running", "finished"])
        await add("kiosk_runs", {
          ...{ kiosk_id: uuid(), user_id: "u", place_kind: "record", module: "Contacts", status },
          ...{ record_id: "two", definition: "{}", state: "{}" },
        });
      await add("mass_mails", {
        ...{ id: mailing, module: "Contacts", template_name: "n", created_by: uuid() },
        ...{ mailbox_id: "m", status: "sending", scheduled_at: "2026-01-01" },
      });
      for (const [index, [record_id, state]] of (
        [
          ["one", "waiting"],
          ["two", "waiting"],
          ["two", "skipped"],
        ] as const
      ).entries())
        await add("mass_mail_recipients", {
          ...{ mass_mail_id: mailing, position: index + 1, record_id, state },
        });
      const template = {
        Subject: "one",
        Who_Id: { module: "Contacts", id: "one" },
        What_Id: { module: "Accounts", id: "one" },
        Participants: [{ type: "contact", id: "two", name: "Two", email: null }],
      };
      await add("activity_series", {
        ...{ record_module: "Events", rule: "r", starts_at_wall: "w" },
        template: JSON.stringify(template),
      });
      await merge();
      expect((await rows("wizard_drafts", "record_id")).sort()).toEqual(["master", "one"]);
      expect(await rows("kiosk_runs", "status, record_id")).toEqual([
        "finished two",
        "running master",
      ]);
      expect(await rows("mass_mail_recipients", "position, record_id")).toEqual([
        "1 master",
        "2 two",
        "3 two",
      ]);
      const [series] = (
        await tx.execute(sql`SELECT template FROM activity_series WHERE organization_id = ${orgId}`)
      ).rows;
      expect(series?.template).toEqual({
        ...template,
        Who_Id: { module: "Contacts", id: "master" },
        Participants: [{ type: "contact", id: "master", name: "Two", email: null }],
      });
    }));

  it("leaves a value without a merged record as it is", () => {
    const value = { a: [1, null, { module: "Leads", id: "one" }], b: { id: "one" } };
    expect(withMergedReferences(value, "Contacts", new Set(["one"]), "master")).toEqual(value);
  });
});
