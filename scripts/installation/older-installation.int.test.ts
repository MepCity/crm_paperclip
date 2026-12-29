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

beforeAll(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "crm-older-installation-"));
});
afterAll(async () => {
  for (const name of databases) await dropDatabase(admin, name);
  await rm(folder, { recursive: true, force: true });
});

it("backs up and restores an installation that ran the first form of a corrected migration", async () => {
  // The installation as it was: the real old file, and nothing that came after it.
  const old = path.join(folder, "migrations");
  await mkdir(old);
  for (const file of await readdir(defaultMigrationsDir))
    if (file.endsWith(".sql") && file < RECEIVE)
      await copyFile(path.join(defaultMigrationsDir, file), path.join(old, file));
  await writeFile(path.join(old, RECEIVE), (await readMigration(RECEIVE, FIRST_HASH)) ?? "");
  const source = newDatabase("older");
  await query(admin, `create database ${source.name}`);
  await runMigrations(source.url, old);
  expect(await receiveHash(source.url)).toBe(FIRST_HASH);
  const org = (
    await query(
      source.url,
      "insert into organizations (name, slug) values ('A', 'older') returning id",
    )
  ).rows[0].id;
  await query(
    source.url,
    "insert into record_store_heads (organization_id, revision) values ($1, 1)",
    [org],
  );
  await query(
    source.url,
    `insert into record_store_entries
        (organization_id, kind, module, entry_key, data, created_revision, created_ordinal)
      values ($1, 'record', 'Contacts', 'one', $2, 1, 1)`,
    [org, { fields: { Last_Name: "One", Email: "one@example.test" } }],
  );
  const files = roots("source");
  for (const root of Object.values(files)) await mkdir(root, { recursive: true });

  const backUp = (when: string) =>
    backupInstallation({
      ...{ databaseUrl: source.url, roots: files, env },
      to: path.join(folder, when),
    });
  const before = await backUp("before");
  await runMigrations(source.url);
  const after = await backUp("after");

  for (const [kind, { folder: from }] of Object.entries({ before, after })) {
    const target = newDatabase(kind);
    await restoreInstallation({ from, databaseUrl: target.url, roots: roots(target.name), env });
    expect(await receiveHash(target.url)).toBe(FIRST_HASH);
    expect(await people(target.url)).toEqual(["One"]);
    // The next start brings the restored database to the present schema, once.
    const { applied } = await runMigrations(target.url);
    expect(applied.length > 0).toBe(kind === "before");
    expect(await people(target.url)).toEqual(["One"]);
    const next = await backupInstallation({
      ...{ databaseUrl: target.url, roots: roots(target.name), env },
      to: path.join(folder, `next-${kind}`),
    });
    expect(next.manifest.catalog).toEqual(after.manifest.catalog);
  }
});
