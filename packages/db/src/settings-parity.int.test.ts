import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { expect, inject, it } from "vitest";
import { runMigrations } from "./migrate";
import { dropDatabase, withDatabase } from "./testing";

/** A new database with every migration, dropped after `work`. */
async function inDatabase(work: (client: pg.Client) => Promise<void>) {
  const adminUrl = inject("crmAdminUrl");
  const name = `crm_parity_${randomBytes(5).toString("hex")}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database ${admin.escapeIdentifier(name)}`).finally(() => admin.end());
  const url = withDatabase(adminUrl, name);
  try {
    await runMigrations(url);
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    await work(client).finally(() => client.end());
  } finally {
    await dropDatabase(adminUrl, name);
  }
}

it("puts the holidays there were into one list and leaves an organization without any alone", async () => {
  await inDatabase(async (client) => {
    const old = [
      { id: "11111111-1111-4111-8111-111111111111", date: "2027-01-01", name: "New Year" },
      { id: "11111111-1111-4111-8111-111111111112", date: "2027-04-23", name: "Children's Day" },
    ];
    await client.query(
      "insert into organizations (name, slug, holidays) values ('Old', 'old-org', $1), ('New', 'new-org', '[]')",
      [JSON.stringify(old)],
    );
    const file = await readFile(
      new URL("../migrations/0355_shift_hours_holiday_lists.sql", import.meta.url),
      "utf8",
    );
    await client.query(file.slice(file.indexOf("UPDATE organizations")));
    const { rows } = await client.query(
      "select slug, holidays, holiday_lists, shifts from organizations order by slug",
    );
    expect(rows[0]).toEqual({ slug: "new-org", holidays: [], holiday_lists: [], shifts: [] });
    expect(rows[1].holiday_lists).toEqual([{ id: expect.any(String), name: null }]);
    const listId = rows[1].holiday_lists[0].id;
    expect(rows[1].holidays).toEqual(old.map((day) => ({ ...day, listId })));
  });
});

it("keeps the signals of existing organizations on, once and without undoing a choice", async () => {
  const adminUrl = inject("crmAdminUrl");
  const name = `crm_parity_${randomBytes(5).toString("hex")}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database ${admin.escapeIdentifier(name)}`).finally(() => admin.end());
  const url = withDatabase(adminUrl, name);
  try {
    await runMigrations(url);
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      const made = await client.query<{ id: string }>(
        "insert into organizations (name, slug) values ('Old', 'old-org') returning id",
      );
      const id = made.rows[0]?.id;
      await client.query(
        `insert into signal_settings (organization_id, source, enabled, updated_by)
         values ($1, 'portal_added', false, $1)`,
        [id],
      );
      const file = await readFile(
        new URL("../migrations/0339_settings_parity.sql", import.meta.url),
        "utf8",
      );
      const backfill = file.slice(0, file.indexOf("-- The line of an export"));
      expect(backfill).toContain("INSERT INTO signal_settings");
      await client.query(backfill);
      await client.query(backfill);
      const settings = await client.query(
        "select source, enabled from signal_settings where organization_id = $1 order by source",
        [id],
      );
      expect(settings.rows).toEqual([
        { source: "appointment_booked", enabled: true },
        { source: "appointment_cancelled", enabled: true },
        { source: "appointment_rescheduled", enabled: true },
        { source: "campaign_responded", enabled: true },
        { source: "portal_added", enabled: false },
        { source: "portal_changed", enabled: true },
      ]);
    } finally {
      await client.end();
    }
  } finally {
    await dropDatabase(adminUrl, name);
  }
});
