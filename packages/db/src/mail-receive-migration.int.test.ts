import { randomBytes } from "node:crypto";
import { copyFile, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { expect, inject, it } from "vitest";
import { defaultMigrationsDir, readMigration, runOwnerMigrations } from "./migrate";
import { dropDatabase, withDatabase } from "./testing";

const RECEIVE = "0378_mail_receive.sql";
const SKIPS = "0381_mail_receive_skip_address.sql";
const LIMIT = "0379_mail_address_candidates.sql";
/** The file as databases that were updated before it was made safe have run it. */
const FIRST_HASH = "79432c8b1d2285e215221977f80bae092d61a3b9e6dc9e2ba72c60fab68afe98";

/** An own database on the migrations before `RECEIVE`, with a person whose note holds "@". */
async function olderDatabase(
  work: (use: { db: pg.Client; dir: string; migrate: () => Promise<string[]> }) => Promise<void>,
) {
  const adminUrl = inject("crmAdminUrl");
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  const name = `crm_receive_${randomBytes(6).toString("hex")}`;
  const dir = await mkdtemp(join(tmpdir(), "crm-receive-migrations-"));
  try {
    await admin.query(`create database ${admin.escapeIdentifier(name)} owner crm_owner`);
    const owner = new URL(withDatabase(adminUrl, name));
    owner.username = "crm_owner";
    owner.password = "test-owner";
    const migrate = async () => (await runOwnerMigrations(owner.toString(), dir)).applied;
    for (const file of await readdir(defaultMigrationsDir))
      if (file.endsWith(".sql") && file < RECEIVE)
        await copyFile(join(defaultMigrationsDir, file), join(dir, file));
    await migrate();
    const db = new pg.Client({ connectionString: withDatabase(adminUrl, name) });
    await db.connect();
    try {
      await work({ db, dir, migrate });
    } finally {
      await db.end();
    }
  } finally {
    await dropDatabase(adminUrl, name);
    await admin.end();
    await rm(dir, { recursive: true, force: true });
  }
}

const addPerson = async (db: pg.Client, fields: Record<string, string>) => {
  const { rows } = await db.query(
    "insert into organizations (name, slug) values ('A', $1) returning id",
    [randomBytes(6).toString("hex")],
  );
  await db.query("insert into record_store_heads (organization_id, revision) values ($1, 1)", [
    rows[0].id,
  ]);
  await db.query(
    `insert into record_store_entries (organization_id, kind, module, entry_key, data, created_revision, created_ordinal)
      values ($1, 'record', 'Contacts', 'one', $2, 1, 1)`,
    [rows[0].id, { fields }],
  );
};
const found = async (db: pg.Client) => {
  await db.query("set enable_seqscan = off");
  const { rows } = await db.query(
    `select entry_key from record_store_entries where kind = 'record' and module = 'Contacts'
      and mail_record_address_candidates(data->'fields') && array['one@example.test']`,
  );
  return rows.map((row) => row.entry_key);
};
const rest = async (dir: string, until = "9") => {
  for (const file of await readdir(defaultMigrationsDir))
    if (file.endsWith(".sql") && file >= RECEIVE && file < until)
      await copyFile(join(defaultMigrationsDir, file), join(dir, file));
};

it("updates an older database whose records hold long texts with an at sign", async () => {
  await olderDatabase(async ({ db, dir, migrate }) => {
    // Random letters cannot be made small enough for one index entry.
    const Description = `write to me@example.test ${randomBytes(7_500).toString("base64")}`;
    await addPerson(db, { Email: "One@example.test", Description });
    await rest(dir);
    expect(await migrate()).toContain(RECEIVE);
    expect(await found(db)).toEqual(["one"]);
  });
});

/** The function and the index as the database has them. */
const shapeOf = async (db: pg.Client) =>
  (
    await db.query(`select pg_get_functiondef('mail_record_address_candidates'::regproc) as function,
        pg_get_indexdef(i.indexrelid) as index, i.indisvalid as valid,
        (select count(*)::int from pg_index where indrelid = i.indrelid) as indexes
      from pg_index i where i.indexrelid = 'mail_records_address_idx'::regclass`)
  ).rows[0];

it("goes on from a database that has run the first form of the migration", async () => {
  const present: { shape?: unknown } = {};
  await olderDatabase(async ({ db, dir, migrate }) => {
    await rest(dir);
    await migrate();
    present.shape = await shapeOf(db);
  });
  await olderDatabase(async ({ db, dir, migrate }) => {
    const first = await readMigration(RECEIVE, FIRST_HASH);
    expect(first).not.toContain("supersedes");
    await writeFile(join(dir, RECEIVE), first ?? "");
    expect(await migrate()).toEqual([RECEIVE]);
    // The first form took every text with an at sign for an address.
    await addPerson(db, {
      Email: "one@example.test",
      Description: `me@example.test ${"x".repeat(400)}`,
    });
    const candidates = `select mail_record_address_candidates(data->'fields') as found
      from record_store_entries`;
    expect((await db.query(candidates)).rows[0].found).toHaveLength(2);
    expect(await shapeOf(db)).not.toEqual(present.shape);

    await rest(dir);
    const later = await migrate();
    expect(later).toContain(LIMIT);
    expect(later).not.toContain(RECEIVE);
    expect(await shapeOf(db)).toEqual(present.shape);
    expect((await db.query(candidates)).rows[0].found).toEqual(["one@example.test"]);
    expect(await found(db)).toEqual(["one"]);
    expect(await migrate()).toEqual([]);
    // Any other text of the file is still an edit.
    await db.query("update crm_migrations set hash = $1 where name = $2", [
      "0".repeat(64),
      RECEIVE,
    ]);
    await expect(migrate()).rejects.toThrow(/edited after it was applied/);
  });
});

it("gives messages that were kept away before the address of their mailbox", async () => {
  await olderDatabase(async ({ db, dir, migrate }) => {
    await rest(dir, SKIPS);
    await migrate();
    const org = (
      await db.query("insert into organizations (name, slug) values ('M', 'm') returning id")
    ).rows[0].id;
    const user = (
      await db.query("insert into users (name, email) values ('M', 'm@example.test') returning id")
    ).rows[0].id;
    const { account } = (
      await db.query(
        `insert into mail_mailboxes (organization_id, id, owner_user_id, provider, status, address,
            sync_window_days, folders)
          values ($1, 'box', $2, 'google', 'disconnected', 'Box@example.test', 30, '{inbox}')
          returning receive_account as account`,
        [org, user],
      )
    ).rows[0];
    await db.query(
      `insert into mail_receive_skips (organization_id, mailbox_id, account, message_key)
        values ($1, 'box', $2, 'known'), ($1, 'box', gen_random_uuid(), 'unknown')`,
      [org, account],
    );
    await rest(dir);
    expect(await migrate()).toContain(SKIPS);
    const { rows } = await db.query(
      "select message_key, mailbox_address from mail_receive_skips order by 1",
    );
    expect(rows).toEqual([
      { message_key: "known", mailbox_address: "box@example.test" },
      { message_key: "unknown", mailbox_address: null },
    ]);
  });
});
