import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { expect, inject, it } from "vitest";
import { defaultMigrationsDir, runOwnerMigrations } from "./migrate";
import { dropDatabase, withDatabase } from "./testing";

const MIGRATION = "0360_approval_rules.sql";

it("backfills an old waiting request once and retains its original definition", async () => {
  const adminUrl = inject("crmAdminUrl");
  const admin = new pg.Client({ connectionString: adminUrl });
  const name = `crm_approval_${randomUUID().replaceAll("-", "")}`;
  const dir = join(tmpdir(), name);
  const database = withDatabase(adminUrl, name);
  const owner = new URL(database);
  owner.username = "crm_owner";
  owner.password = "test-owner";
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${admin.escapeIdentifier(name)} OWNER crm_owner`);
    await mkdir(dir);
    for (const migration of await readdir(defaultMigrationsDir))
      if (migration.endsWith(".sql") && migration < MIGRATION)
        await copyFile(join(defaultMigrationsDir, migration), join(dir, migration));
    await runOwnerMigrations(owner.toString(), dir);

    const db = new pg.Client({ connectionString: database });
    await db.connect();
    try {
      const {
        rows: [user],
      } = await db.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [
        "Approver",
        "approval-migration@example.test",
      ]);
      const {
        rows: [org],
      } = await db.query(
        "INSERT INTO organizations (name, slug) VALUES ('Approval test', 'approval-test') RETURNING id",
      );
      await db.query(
        "INSERT INTO memberships (organization_id, user_id, role) VALUES ($1, $2, 'admin')",
        [org.id, user.id],
      );
      const stages = [
        { name: "Initial", approvers: { kind: "users", refs: [user.id] }, rule: "any" },
        { name: "Pending stage", approvers: { kind: "users", refs: [user.id] }, rule: "any" },
      ];
      const updates = [{ kind: "field_update", field: "Description", value: "Approved" }];
      const {
        rows: [process],
      } = await db.query(
        `INSERT INTO approval_processes
        (organization_id, kind, name, module, trigger, steps, on_approve, active, created_by)
        VALUES ($1, 'approval', 'Original', 'Leads', 'create', $2, $3, true, $4) RETURNING id`,
        [org.id, JSON.stringify(stages), JSON.stringify(updates), user.id],
      );
      const {
        rows: [request],
      } = await db.query(
        `INSERT INTO approval_requests
        (organization_id, process_id, kind, record_module, record_id, record_label, submitter_user_id, current_step, status)
        VALUES ($1, $2, 'approval', 'Leads', '1', 'Lead', $3, 2, 'pending') RETURNING id`,
        [org.id, process.id, user.id],
      );
      await db.query(
        `INSERT INTO approval_request_approvers (organization_id, request_id, step, user_id)
        VALUES ($1, $2, 2, $3)`,
        [org.id, request.id, user.id],
      );

      await copyFile(join(defaultMigrationsDir, MIGRATION), join(dir, MIGRATION));
      await runOwnerMigrations(owner.toString(), dir);
      const expected = {
        id: process.id,
        flow: "sequential",
        steps: stages,
        onApprove: updates,
        approverEdit: { kind: "all" },
        editRejected: true,
        rejectionScope: "all",
      };
      const {
        rows: [saved],
      } = await db.query("SELECT rules, steps FROM approval_processes WHERE id = $1", [process.id]);
      expect(saved.rules).toHaveLength(1);
      expect(saved.rules[0]).toMatchObject(expected);
      expect(saved.steps).toEqual(stages);
      await db.query(
        "UPDATE approval_processes SET name = 'New name', rules = jsonb_set(rules, '{0,onApprove}', '[]') WHERE id = $1",
        [process.id],
      );
      await db.query(await readFile(join(dir, MIGRATION), "utf8"));
      const {
        rows: [waiting],
      } = await db.query(
        "SELECT status, current_step, rule_snapshot FROM approval_requests WHERE id = $1",
        [request.id],
      );
      expect(waiting).toMatchObject({
        status: "pending",
        current_step: 2,
        rule_snapshot: { ...expected, position: 1, processName: "Original" },
      });
      expect(
        (
          await db.query("SELECT state FROM approval_request_approvers WHERE request_id = $1", [
            request.id,
          ])
        ).rows,
      ).toEqual([{ state: "pending" }]);
      await db.query("SET ROLE crm_app");
      await db.query("SELECT set_config('app.org_id', $1, false)", [randomUUID()]);
      expect(
        (await db.query("SELECT rule_snapshot FROM approval_requests WHERE id = $1", [request.id]))
          .rows,
      ).toHaveLength(0);
      await db.query("SELECT set_config('app.org_id', $1, false)", [org.id]);
      expect(
        (await db.query("SELECT rule_snapshot FROM approval_requests WHERE id = $1", [request.id]))
          .rows,
      ).toHaveLength(1);
    } finally {
      await db.end();
    }
  } finally {
    await admin.end();
    await dropDatabase(adminUrl, name);
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);
