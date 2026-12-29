import { randomBytes } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { defaultMigrationsDir, readMigration, runMigrations } from "@crm/db/migrate";
import { dropDatabase, withDatabase } from "@crm/db/testing";
import pg from "pg";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import "../../packages/db/src/vitest-global-setup";
import { backupInstallation } from "./backup";
import { restoreInstallation } from "./restore";

const RECEIVE = "0378_mail_receive.sql";
const RELEASED = "0379_mail_address_candidates.sql";
const FIRST_HASH = "79432c8b1d2285e215221977f80bae092d61a3b9e6dc9e2ba72c60fab68afe98";
const env = {
  APP_SECRET: "integration-test-secret-with-more-than-32-characters",
  SECRET_BOX_KEYS: `one:${randomBytes(32).toString("base64")}`,
  SECRET_BOX_ACTIVE_KEY_ID: "one",
};
const admin = inject("crmAdminUrl");
const databases: string[] = [];
let folder: string;

const roots = (name: string) => ({
  attachments: path.join(folder, name, "attachments"),
  backups: path.join(folder, name, "backups"),
  exports: path.join(folder, name, "exports"),
});
const newDatabase = (kind: string) => {
  const name = `crm_${kind}_${randomBytes(4).toString("hex")}`;
  databases.push(name);
  return { name, url: withDatabase(admin, name) };
};
async function query(url: string, text: string, values: unknown[] = []) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client.query(text, values).finally(() => client.end());
}
const receiveHash = async (url: string) =>
  (await query(url, "select hash from crm_migrations where name = $1", [RECEIVE])).rows[0]?.hash;
const people = async (url: string) =>
  (
    await query(
      url,
      `select data->'fields'->>'Last_Name' as name from record_store_entries
        where mail_record_address_candidates(data->'fields') && array['one@example.test']`,
    )
  ).rows.map((row) => row.name);

/** What the migrations after the release find in an installation that is in use. */
async function fill(url: string) {
  const one = async (text: string, values: unknown[] = []) =>
    (await query(url, text, values)).rows[0]?.id as string;
  const org = await one(
    "insert into organizations (name, slug) values ('A', 'older') returning id",
  );
  const [ahead, behind] = [
    await one("insert into users (email, name) values ('a@example.test', 'A') returning id"),
    await one("insert into users (email, name) values ('b@example.test', 'B') returning id"),
  ];
  await query(
    url,
    `insert into memberships (organization_id, user_id, role)
      values ($1, $2, 'member'), ($1, $3, 'admin')`,
    [org, ahead, behind],
  );
  const role = await one(
    "insert into access_roles (organization_id, name) values ($1, 'Top') returning id",
    [org],
  );
  for (const [user, kind] of [
    [ahead, "administrator"],
    [behind, "standard"],
  ])
    await query(
      url,
      `with profile as (
          insert into access_profiles (organization_id, name, kind, permissions)
            values ($1, $3, $3, '{}') returning id)
        insert into member_access (organization_id, user_id, profile_id, role_id)
          select $1, $2, id, $4 from profile`,
      [org, user, kind, role],
    );
  await query(url, "insert into record_store_heads (organization_id, revision) values ($1, 1)", [
    org,
  ]);
  await query(
    url,
    `insert into record_store_entries
        (organization_id, kind, module, entry_key, data, created_revision, created_ordinal)
      values ($1, 'record', 'Contacts', 'one', $2, 1, 1)`,
    [org, { fields: { Last_Name: "One", Email: "one@example.test" } }],
  );
  await query(
    url,
    `insert into activity_series (organization_id, record_module, rule, starts_at_wall, template)
      values ($1, 'Tasks', 'FREQ=MONTHLY;INTERVAL=1;COUNT=4', '2027-01-31', '{}')`,
    [org],
  );
  await query(url, "insert into mail_sender_settings (organization_id) values ($1)", [org]);
  await query(
    url,
    `with box as (
        insert into mail_mailboxes
            (organization_id, id, owner_user_id, provider, status, sync_window_days, folders, address)
          values ($1, 'box', $2, 'google', 'connected', 30, '{inbox}', 'Box@example.test')
          returning id, receive_account)
      insert into mail_receive_skips (organization_id, mailbox_id, account, message_key)
        select $1, id, receive_account, 'seen' from box`,
    [org, ahead],
  );
}
const upgraded = async (url: string) => ({
  roles: (
    await query(
      url,
      "select u.name, m.role from memberships m join users u on u.id = m.user_id order by u.name",
    )
  ).rows,
  series: (await query(url, "select status, clamps_short_months from activity_series")).rows,
  sending: (await query(url, "select sending, sending_revision from mail_sender_settings")).rows,
  skips: (await query(url, "select message_key, mailbox_address from mail_receive_skips")).rows,
});

beforeAll(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "crm-older-installation-"));
});
afterAll(async () => {
  for (const name of databases) await dropDatabase(admin, name);
  await rm(folder, { recursive: true, force: true });
});

it.each([
  ["the first form of a corrected migration", RECEIVE],
  ["everything of the release before mail permission", RELEASED],
])("backs up, brings up and restores an installation that ran %s", async (_, last) => {
  // The installation as it was: the real old file, and nothing that came after it.
  const old = path.join(folder, `migrations-${last}`);
  await mkdir(old);
  for (const file of await readdir(defaultMigrationsDir))
    if (file.endsWith(".sql") && file <= last && file !== RECEIVE)
      await copyFile(path.join(defaultMigrationsDir, file), path.join(old, file));
  await writeFile(path.join(old, RECEIVE), (await readMigration(RECEIVE, FIRST_HASH)) ?? "");
  const source = newDatabase("older");
  await query(admin, `create database ${source.name}`);
  await runMigrations(source.url, old);
  expect(await receiveHash(source.url)).toBe(FIRST_HASH);
  await fill(source.url);
  const files = roots(source.name);
  for (const root of Object.values(files)) await mkdir(root, { recursive: true });

  const backUp = (when: string) =>
    backupInstallation({
      ...{ databaseUrl: source.url, roots: files, env },
      to: path.join(folder, `${when}-${source.name}`),
    });
  const before = await backUp("before");
  const present = (await readdir(defaultMigrationsDir)).filter((file) => file.endsWith(".sql"));
  const later = present.filter((file) => file > last).sort();
  expect((await runMigrations(source.url)).applied).toEqual(later);
  const brought = {
    roles: [
      { name: "A", role: "admin" },
      { name: "B", role: "member" },
    ],
    series: [{ status: "active", clamps_short_months: false }],
    sending: [{ sending: "closed", sending_revision: 0 }],
    skips: [{ message_key: "seen", mailbox_address: "box@example.test" }],
  };
  expect(await upgraded(source.url)).toEqual(brought);
  const after = await backUp("after");

  for (const [kind, { folder: from }] of Object.entries({ before, after })) {
    const target = newDatabase(kind);
    await restoreInstallation({ from, databaseUrl: target.url, roots: roots(target.name), env });
    expect(await receiveHash(target.url)).toBe(FIRST_HASH);
    expect(await people(target.url)).toEqual(["One"]);
    // The next start brings the restored database to the present schema, once.
    const { applied } = await runMigrations(target.url);
    expect(applied).toEqual(kind === "before" ? later : []);
    expect(await upgraded(target.url)).toEqual(brought);
    expect(await people(target.url)).toEqual(["One"]);
    const next = await backupInstallation({
      ...{ databaseUrl: target.url, roots: roots(target.name), env },
      to: path.join(folder, `next-${target.name}`),
    });
    expect(next.manifest.catalog).toEqual(after.manifest.catalog);
  }
});
