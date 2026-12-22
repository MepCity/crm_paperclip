import { randomBytes, randomUUID } from "node:crypto";
import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultMigrationsDir, runMigrations } from "@crm/db/migrate";
import { dropDatabase, withDatabase } from "@crm/db/testing";
import { Client } from "pg";
import { expect, inject, it } from "vitest";
import { jobKey } from "../jobs";

it("moves the timers of an earlier version into the job queue under the keys used today", async () => {
  const adminUrl = inject("crmAdminUrl" as never) as string;
  const name = `crm_timers_${randomBytes(5).toString("hex")}`;
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database ${admin.escapeIdentifier(name)}`);
  await admin.end();
  const url = withDatabase(adminUrl, name);
  const before = await mkdtemp(join(tmpdir(), "crm-migrations-"));
  try {
    for (const file of await readdir(defaultMigrationsDir))
      if (file.endsWith(".sql") && file < "0034")
        await cp(join(defaultMigrationsDir, file), join(before, file));
    await runMigrations(url, before);
    const client = new Client({ connectionString: url });
    await client.connect();
    try {
      const [org, run, rule, tired] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      const due = "2027-01-02T03:04:05.678Z";
      await client.query("insert into organizations (id, name, slug) values ($1, 'Mep', 'mep')", [
        org,
      ]);
      await client.query(
        `insert into workflow_rules select * from jsonb_populate_record(null::workflow_rules, $1)`,
        [
          {
            organization_id: org,
            id: rule,
            module: "Deals",
            name: "Rule",
            description: "",
            active: true,
            position: 0,
            trigger: {},
            branches: [],
            created_by: "u",
            updated_by: "u",
            created_at: due,
            updated_at: due,
            revision: 1,
          },
        ],
      );
      await client.query(
        `insert into automation_runs (organization_id, id, event_key, rule_id, rule_name, module,
           record_id, record_label, trigger, branch, status, actions, due_at, actor_user_id, root_id, path)
         values ($1, $2, 'k', $3, 'Rule', 'Leads', '17', 'Lead', 'create', 0, 'scheduled', '[]', $4,
           'u', $5, '[]')`,
        [org, run, rule, due, randomUUID()],
      );
      const timer = (key: string, payload: object, attempts = 0) =>
        client.query(
          "insert into automation_timers (organization_id, key, run_at, payload, attempts) values ($1, $2, $3, $4, $5)",
          [org, key, due, payload, attempts],
        );
      await timer(`run:${run}`, { runId: run });
      const day = { module: "Deals", recordId: "18", dueAt: due };
      await timer(`date:${rule}:18`, { ruleId: rule, ...day });
      await timer(`date:${tired}:18`, { ruleId: tired, ...day }, 5);

      expect((await runMigrations(url)).applied).toContain("0034_automation_jobs.sql");
      const ms = Date.parse(due);
      const { rows } = await client.query(
        "select kind, payload, idempotency_key, run_at, status from jobs order by kind desc, status desc",
      );
      const date = (ruleId: string, status: string) => ({
        kind: "automation_date",
        payload: { ruleId, moduleRef: "Deals", recordId: "18", dueRef: String(ms) },
        idempotency_key: jobKey("rule-date", ruleId, "18", ms),
        run_at: new Date(due),
        status,
      });
      expect(rows).toEqual([
        {
          kind: "automation_run",
          payload: { runId: run, moduleRef: "Leads", recordId: "17", dueRef: String(ms) },
          idempotency_key: jobKey("rule-run", run, ms),
          run_at: new Date(due),
          status: "queued",
        },
        date(rule, "queued"),
        date(tired, "failed"),
      ]);
    } finally {
      await client.end();
    }
  } finally {
    await rm(before, { recursive: true, force: true });
    await dropDatabase(adminUrl, name);
  }
});
