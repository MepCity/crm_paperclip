import { createHash, randomBytes } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { dropDatabase, withDatabase } from "@crm/db/testing";
import pg from "pg";
import { afterAll, beforeAll, expect, inject, it, vi } from "vitest";
import {
  LocalDiskBlobStore,
  openContentBlob,
  storeContentBlob,
} from "../../packages/core/src/attachments";
import { createConnection } from "../../packages/core/src/connections";
import { syncMailbox } from "../../packages/core/src/mail/connectors/gmail/sync";
import { createPostgresMailRepository } from "../../packages/core/src/mail/storage";
import * as mcp from "../../packages/core/src/mcp";
import { loadSecretBoxFromEnv } from "../../packages/core/src/secrets/secret-box";
import { createTestOrganization } from "../../packages/core/src/testing";
import { backupInstallation } from "./backup";
import "../../packages/db/src/vitest-global-setup";
import { MANIFEST, type Roots } from "./format";
import { restoreInstallation } from "./restore";

const ODD = "İğne \"tırnak\" \\ ters\nsatır\r\t\u2028 {virgül,NULL} 'x' 😀";
const env = {
  APP_SECRET: "integration-test-secret-with-more-than-32-characters",
  SECRET_BOX_KEYS: `old:${randomBytes(32).toString("base64")},new:${randomBytes(32).toString("base64")}`,
  SECRET_BOX_ACTIVE_KEY_ID: "new",
};
type Org = Awaited<ReturnType<typeof createTestOrganization>>;

const admin = inject("crmAdminUrl");
const sourceUrl = () => process.env.DATABASE_URL ?? "";
const databases: string[] = [];
let folder: string;
let source: Roots;
let first: Org;
let second: Org;
let blobId: string;
let backup: Awaited<ReturnType<typeof backupInstallation>>;

const stream = (text: string) => new Blob([text]).stream();
const EXPORTED = "00000000-0000-4000-8000-000000000001";
const ARCHIVE = "00000000-0000-4000-8000-000000000003";
const EXPORT_LOST = "00000000-0000-4000-8000-000000000002";

/** What a provider hands over: one message, whose file stays there, and one written here. */
async function receiveMail() {
  const { orgId: organizationId, userId: ownerUserId } = first.ctx;
  const repository = createPostgresMailRepository();
  const mailboxId = "box";
  await repository.createMailbox({
    ...{ organizationId, id: mailboxId, ownerUserId, provider: "google", status: "connected" },
    ...{ credentialRef: null, lastSyncAt: null, lastError: null },
  });
  const message = (id: string, folder: "inbox" | "sent") => ({
    ...{ organizationId, id, mailboxId, threadId: "thread", providerMessageKey: id, folder },
    ...{ messageIdHeader: null, inReplyTo: null, references: [], subject: ODD, summary: "" },
    ...{ from: [{ address: "a@example.test" }], to: [{ address: "b@example.test" }], cc: [] },
    ...{ bcc: [], sentAt: null, receivedAt: null, bodyRef: id, sharedByOwner: false },
  });
  const thread = { organizationId, id: "thread", mailboxId, providerThreadKey: "thread" };
  await syncMailbox(
    {
      listChanges: async () => ({ messageIds: ["in", "out"], nextCursor: "2" }),
      fetchMessage: async (_box, id) => ({
        thread: { ...thread, source: "provider" },
        message: message(id, id === "in" ? "inbox" : "sent"),
        attachments: [
          {
            ...{ organizationId, id: `file-${id}`, messageId: id, name: "a.txt", size: 13 },
            ...{ contentType: "text/plain", storage: "not_stored", blobRef: null },
          },
        ],
      }),
      sendRaw: async () => ({ providerMessageKey: "" }),
      revoke: async () => {},
      disconnect: async () => {},
    },
    repository,
    { organizationId, id: mailboxId, credentialRef: "none" },
    null,
  );
  await repository.putBody(organizationId, mailboxId, "in", { body: `received ${ODD}` });
  await query(
    sourceUrl(),
    `UPDATE mail_attachments SET storage = 'stored', blob_ref = 'draft:x', blob_id = $2
      WHERE organization_id = $1 AND id = 'file-out'`,
    [organizationId, blobId],
  );
}

let access: string;
/** A client that a person let in through MCP, and a call of it that may come again. */
async function connectClient() {
  const REDIRECT = "https://client.example/cb";
  const client = mcp.registerClient({ client_name: "Client", redirect_uris: [REDIRECT] });
  if (!client) throw new Error("not registered");
  const verifier = randomBytes(32).toString("base64url");
  const code = await mcp.grantCode(first.ctx, {
    ...{ server: "crm-data-insights", client, scopes: ["mcp:read"], redirectUri: REDIRECT },
    challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  const tokens = await mcp.tradeCode({
    ...{ code, verifier, clientId: client.id, redirectUri: REDIRECT, origin: "https://crm.test" },
  });
  if ("error" in tokens) throw new Error(tokens.error);
  access = tokens.access;
  await mcp.requestKeys(first.ctx, "repeated-call").note("content", "42");
}

/** A database name that does not exist yet and three folders beside it. */
function emptyTarget() {
  const name = `crm_restored_${randomBytes(4).toString("hex")}`;
  databases.push(name);
  return {
    name,
    url: withDatabase(admin, name),
    roots: {
      attachments: path.join(folder, name, "attachments"),
      backups: path.join(folder, name, "backups"),
      exports: path.join(folder, name, "exports"),
    },
  };
}
async function query(url: string, text: string, values: unknown[] = []) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client.query(text, values).finally(() => client.end());
}
const databasesLike = async (pattern: string) =>
  (await query(admin, "SELECT datname FROM pg_database WHERE datname LIKE $1", [pattern])).rows.map(
    (row) => row.datname as string,
  );
const restore = (from: string, target: ReturnType<typeof emptyTarget>, more = {}) =>
  restoreInstallation({ from, databaseUrl: target.url, roots: target.roots, env, ...more });

beforeAll(async () => {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  folder = await mkdtemp(path.join(tmpdir(), "crm-installation-"));
  source = {
    attachments: path.join(folder, "source/attachments"),
    backups: path.join(folder, "source/backups"),
    exports: path.join(folder, "source/exports"),
  };
  first = await createTestOrganization();
  second = await createTestOrganization();
  await createConnection(first.ctx, {
    name: "Kargo",
    apiName: "Kargo",
    description: ODD,
    kind: "bearer",
    hosts: ["api.example.test"],
    secret: "sealed-value",
  });
  const blobs = new LocalDiskBlobStore(source.attachments);
  blobId = await storeContentBlob(
    first.ctx,
    blobs,
    { body: stream("document text"), fileName: "a.txt", maxBytes: 1000 },
    async (tx, blob) => {
      // The reference keeps the clean-up of the application away from it.
      const { sql } = await import("@crm/db");
      await tx.execute(sql`INSERT INTO record_files (organization_id, blob_id, name, created_by)
        VALUES (${first.ctx.orgId}, ${blob.id}, 'a.txt', ${first.ctx.userId})`);
      return blob.id;
    },
  );
  await receiveMail();
  const db = new pg.Client({ connectionString: sourceUrl() });
  await db.connect();
  try {
    const org = first.ctx.orgId;
    await db.query(
      "INSERT INTO record_store_heads (organization_id, revision) VALUES ($1, 3), ($2, 1)",
      [org, second.ctx.orgId],
    );
    const entry = `INSERT INTO record_store_entries
      (organization_id, kind, module, entry_key, data, created_revision, created_ordinal)
      VALUES ($1, 'record', $2, $3, $4, 1, $5)`;
    await db.query(entry, [org, "Leads", "1", { id: "1", fields: { Last_Name: ODD } }, 0]);
    await db.query(entry, [second.ctx.orgId, "Leads", "1", { id: "1", fields: {} }, 0]);
    // A file whose bytes were lost before the backup.
    const lost = { $type: "file", $state: "ready", $storage_key: "gone", $checksum: "00" };
    await db.query(entry, [org, "Attachments", "2", { id: "2", fields: lost }, 1]);
    const { rows } = await db.query(
      "INSERT INTO chat_conversations (organization_id, kind, name, created_by) VALUES ($1, 'group', 'Ekip', $2) RETURNING id",
      [org, first.ctx.userId],
    );
    await db.query(
      "INSERT INTO chat_messages (organization_id, conversation_id, author_user_id, body, seq) VALUES ($1, $2, $3, $4, 1)",
      [org, rows[0].id, first.ctx.userId, `merhaba ${ODD}`],
    );
    for (const { ctx } of [first, second]) {
      await db.query(
        "INSERT INTO compliance_settings (organization_id, enabled, updated_by) VALUES ($1, true, 'x')",
        [ctx.orgId],
      );
      await db.query(
        "INSERT INTO compliance_health (organization_id, enabled, updated_by) VALUES ($1, true, 'x')",
        [ctx.orgId],
      );
      await db.query(
        "INSERT INTO field_masking (organization_id, exits, updated_by) VALUES ($1, '{}', 'x')",
        [ctx.orgId],
      );
      await db.query(
        `INSERT INTO compliance_records (organization_id, module, record_id, basis, updated_by)
          VALUES ($1, 'Leads', '1', 'consent', 'x')`,
        [ctx.orgId],
      );
      await db.query(
        "INSERT INTO compliance_erasures (organization_id, subject, records, erased_by) VALUES ($1, 'address:x', 1, 'x')",
        [ctx.orgId],
      );
    }
    const kpi = await db.query(
      `INSERT INTO motivator_kpis (organization_id, name, module, time_field, recipient, points, updated_by)
        VALUES ($1, 'Won', 'Deals', 'Closing_Date', 'Owner', '{"kind":"fixed","value":5}', 'x') RETURNING id`,
      [org],
    );
    await db.query(
      `INSERT INTO motivator_targets (organization_id, name, kpi_id, unit, badge, entries, next_from, updated_by)
        VALUES ($1, 'May', $2, 'month', 'star', '[]', '2026-05-01', 'x')`,
      [org, kpi.rows[0].id],
    );
    // A sandbox points at its production organization, which has to come back first.
    await db.query("UPDATE organizations SET sandbox_of = $1 WHERE id = $2", [
      org,
      second.ctx.orgId,
    ]);
    const sandbox = await db.query(
      `INSERT INTO sandboxes (organization_id, salt, copy_id, name, kind, created_by, updated_by)
        VALUES ($1, 'salt', $2, 'Trial', 'configuration', $3, $3) RETURNING id`,
      [org, second.ctx.orgId, first.ctx.userId],
    );
    await db.query("INSERT INTO sandbox_users VALUES ($1, $2, $3)", [
      org,
      sandbox.rows[0].id,
      first.ctx.userId,
    ]);
    await db.query("INSERT INTO sandbox_baseline VALUES ($1, $2, 'query', 'a', 'print')", [
      org,
      sandbox.rows[0].id,
    ]);
    await db.query(
      `INSERT INTO sandbox_deployments (organization_id, sandbox_id, sandbox_name, deployed_by, items)
        VALUES ($1, $2, 'Trial', $3, '[]')`,
      [org, sandbox.rows[0].id, first.ctx.userId],
    );
    await db.query(
      `INSERT INTO configuration_transfers (organization_id, key_hash, created_by, expires_at)
        VALUES ($1, 'hash', $2, now() + interval '1 day')`,
      [org, first.ctx.userId],
    );
    const program = await db.query(
      `INSERT INTO partner_programs (organization_id, name, kind, cycle, tiers, updated_by)
        VALUES ($1, 'Resellers', 'flat', 'month', '[]', 'x') RETURNING id`,
      [org],
    );
    await db.query(
      `INSERT INTO partner_memberships (organization_id, company_id, program_id, tier_id, tier_since)
        VALUES ($1, '7', $2, uuidv7(), '2026-05-01')`,
      [org, program.rows[0].id],
    );
    await db.query(
      `INSERT INTO partner_membership_events (organization_id, program_id, company_id, kind, actor_id)
        VALUES ($1, $2, '7', 'added', 'x')`,
      [org, program.rows[0].id],
    );
    await db.query(
      `INSERT INTO partner_company_merges (organization_id, company_id, into_company_id)
        VALUES ($1, '8', '7')`,
      [org],
    );
    await db.query(
      "INSERT INTO installed_apps (organization_id, app, installed_by) VALUES ($1, 'prm', $2)",
      [org, first.ctx.userId],
    );
    await db.query(
      "INSERT INTO partner_settings (organization_id, registration, updated_by) VALUES ($1, '{}', 'x')",
      [org],
    );
    const plan = await db.query(
      `INSERT INTO incentive_plans (organization_id, name, code, config, from_day, to_day,
          activated_at, currency, places, created_by, updated_by)
        VALUES ($1, 'Deals', 'D', '{}', '2026-01-01', '2026-12-31', now(), 'TRY', 2, $2, $2)
        RETURNING id`,
      [org, first.ctx.userId],
    );
    const commission = await db.query(
      `INSERT INTO incentive_commissions (organization_id, plan_id, recipient_kind, recipient_id,
          source_key, module, event_day, base, earned, detail, state, round)
        VALUES ($1, $2, 'user', $3, 'record:1', 'Deals', '2026-05-01', 1000, 50.25, '{}', 'approved', 1)
        RETURNING id`,
      [org, plan.rows[0].id, first.ctx.userId],
    );
    const payment = await db.query(
      `INSERT INTO incentive_payments (organization_id, commission_id, round, amount)
        VALUES ($1, $2, 1, 50.25) RETURNING id`,
      [org, commission.rows[0].id],
    );
    await db.query(
      `INSERT INTO incentive_entries (organization_id, commission_id, number, kind, amount, base,
          earned, state, payment_id)
        VALUES ($1, $2, 1, 'earning', 50.25, 1000, 50.25, 'approved', $3)`,
      [org, commission.rows[0].id, payment.rows[0].id],
    );
    await db.query(
      `INSERT INTO motivator_channels (organization_id, name, slides, viewers, updated_by)
        VALUES ($1, 'Hall', '[]', '[]', 'x')`,
      [org],
    );
  } finally {
    await db.end();
  }
  await connectClient();
  await mkdir(path.join(source.backups, first.ctx.orgId, ARCHIVE), { recursive: true });
  await writeFile(path.join(source.backups, first.ctx.orgId, ARCHIVE, "1.zip"), "archive");
  await query(
    sourceUrl(),
    `INSERT INTO data_backups (organization_id, id, origin, status, requested_by, finished_at,
        expires_at, parts)
      VALUES ($1, $2, 'now', 'ready', $3, now(), now() + interval '7 days',
        '[{"file":"1.zip"},{"file":"2.zip"}]')`,
    [first.ctx.orgId, ARCHIVE, first.ctx.userId],
  );
  await query(
    sourceUrl(),
    `INSERT INTO transfer_exports (organization_id, id, module, file_name, scope, request, columns,
        created_by, created_at, finished_at, status, file)
      SELECT $1, id, 'Leads', 'Leads.csv', '{"kind":"selected"}', '{}', '[]', $2, now(), now(),
        'completed', 'stored' FROM unnest($3::uuid[]) AS id`,
    [first.ctx.orgId, first.ctx.userId, [EXPORTED, EXPORT_LOST]],
  );
  await mkdir(path.join(source.exports, first.ctx.orgId), { recursive: true });
  await writeFile(path.join(source.exports, first.ctx.orgId, `${EXPORTED}.csv.gz`), "export");
  await writeFile(path.join(source.exports, first.ctx.orgId, ".next.part"), "half");
  // Both are unfinished work of the running application.
  await mkdir(path.join(source.backups, first.ctx.orgId, "next.lease"), { recursive: true });
  await writeFile(path.join(source.backups, first.ctx.orgId, "next.lease/1.zip"), "half");
  await mkdir(path.join(source.attachments, ".staging", first.ctx.orgId), { recursive: true });
  await writeFile(path.join(source.attachments, ".staging", first.ctx.orgId, "x"), "half");

  backup = await backupInstallation({
    to: path.join(folder, "backups-of-the-test"),
    databaseUrl: sourceUrl(),
    roots: source,
    env,
    duringSnapshot: async () => {
      // The application goes on: none of this belongs to the frozen moment.
      await query(sourceUrl(), "UPDATE organizations SET name = 'later' WHERE id = $1", [
        second.ctx.orgId,
      ]);
      await query(sourceUrl(), "INSERT INTO users (name, email) VALUES ('later', 'later@x.test')");
      await query(sourceUrl(), "DELETE FROM record_files");
      await query(sourceUrl(), "DELETE FROM mail_mailboxes");
      await query(sourceUrl(), "DELETE FROM content_blobs");
      await blobs.delete({ orgId: org(), attachmentId: blobId });
    },
  });
}, 120_000);
const org = () => first.ctx.orgId;

afterAll(async () => {
  vi.unstubAllEnvs();
  for (const name of [...databases, ...(await databasesLike("crm_before_restore_%"))])
    await dropDatabase(admin, name);
  if (folder) await rm(folder, { recursive: true, force: true });
});

it("writes a private backup without any secret and names the files that were lost", async () => {
  expect((await stat(backup.folder)).mode & 0o777).toBe(0o700);
  for (const entry of await readdir(backup.folder, { withFileTypes: true, recursive: true })) {
    const { mode } = await stat(path.join(entry.parentPath, entry.name));
    expect(mode & 0o777).toBe(entry.isDirectory() ? 0o700 : 0o600);
  }
  const manifest = await readFile(path.join(backup.folder, MANIFEST), "utf8");
  for (const value of [
    env.APP_SECRET,
    ...env.SECRET_BOX_KEYS.split(/[:,]/).filter((v) => v.length > 9),
  ])
    expect(manifest).not.toContain(value);
  expect(manifest).not.toContain(folder);
  expect(backup.manifest.fileProblems).toEqual([
    { root: "attachments", path: `${org()}/gone`, problem: "missing" },
    { root: "backups", path: `${org()}/${ARCHIVE}/2.zip`, problem: "missing" },
    { root: "exports", path: `${org()}/${EXPORT_LOST}.csv.gz`, problem: "missing" },
  ]);
  expect(backup.manifest.files.exports?.map((file) => file.path)).toEqual([
    `${org()}/${EXPORTED}.csv.gz`,
  ]);
  expect(backup.manifest.files.attachments?.map((file) => file.path)).toEqual([
    `${org()}/${blobId}`,
  ]);
  expect(backup.manifest.files.backups?.map((file) => file.path)).toEqual([
    `${org()}/${ARCHIVE}/1.zip`,
  ]);
});

it("restores the frozen moment into an empty installation", async () => {
  const target = emptyTarget();
  const { setAside } = await restore(backup.folder, target);
  expect(setAside).toEqual([]);

  const name = (
    await query(target.url, "SELECT name FROM organizations WHERE id = $1", [second.ctx.orgId])
  ).rows[0].name;
  expect(name).not.toBe("later");
  expect((await query(target.url, "SELECT 1 FROM users WHERE name = 'later'")).rowCount).toBe(0);
  const lead = await query(
    target.url,
    "SELECT data FROM record_store_entries WHERE organization_id = $1 AND module = 'Leads'",
    [org()],
  );
  expect(lead.rows[0].data.fields.Last_Name).toBe(ODD);
  // Computed columns are computed again, and the next number is a new one.
  expect(
    (
      await query(
        target.url,
        "SELECT 1 FROM chat_messages WHERE search @@ to_tsquery('simple', 'merhaba')",
      )
    ).rowCount,
  ).toBe(1);
  const next = await query(
    target.url,
    "SELECT nextval('chat_change_seq') > (SELECT max(changed_seq) FROM chat_messages) AS free",
  );
  expect(next.rows[0].free).toBe(true);

  // A connected client goes on after a restore; its token is stored as a hash alone.
  const grants = await query(
    target.url,
    `SELECT g.user_id, (SELECT record_id FROM mcp_request_keys k
        WHERE k.organization_id = g.organization_id) AS made
      FROM mcp_grants g JOIN mcp_tokens t ON t.grant_id = g.id WHERE t.token_hash = $1`,
    [createHash("sha256").update(access).digest("hex")],
  );
  expect(grants.rows).toEqual([{ user_id: first.ctx.userId, made: "42" }]);

  // Row level security works in the restored database, not only on paper.
  const app = new pg.Client({ connectionString: target.url });
  await app.connect();
  try {
    await app.query("SET ROLE crm_app");
    const rows = async () =>
      (await app.query("SELECT DISTINCT organization_id AS id FROM record_store_entries")).rows;
    expect(await rows()).toEqual([]);
    await app.query("SELECT set_config('app.org_id', $1, false)", [second.ctx.orgId]);
    expect(await rows()).toEqual([{ id: second.ctx.orgId }]);
    // Mail comes back with its text and files, and only to its own organization.
    const mail = async () =>
      (
        await app.query(`SELECT m.id, b.body, a.blob_id AS file FROM mail_messages m
          JOIN mail_attachments a ON a.message_id = m.id
          LEFT JOIN mail_bodies b ON b.ref = m.body_ref ORDER BY m.id`)
      ).rows;
    expect(await mail()).toEqual([]);
    await app.query("SELECT set_config('app.org_id', $1, false)", [org()]);
    expect(await mail()).toEqual([
      { id: "in", body: `received ${ODD}`, file: null },
      { id: "out", body: null, file: blobId },
    ]);
    await app.query("SELECT set_config('app.org_id', $1, false)", [second.ctx.orgId]);
    await expect(app.query("SELECT * FROM accounts")).rejects.toThrow("permission denied");
    // A function that runs with the rights of its owner erases in one organization only.
    await app.query("SELECT compliance_forget('{Leads}', '{1}', '')");
  } finally {
    await app.end();
  }

  expect(
    (await query(target.url, "SELECT organization_id AS id FROM compliance_records")).rows,
  ).toEqual([{ id: org() }]);
  await query(target.url, "DELETE FROM motivator_kpis");
  expect((await query(target.url, "SELECT 1 FROM motivator_targets")).rowCount).toBe(0);

  // The installed apps come back, or their records would be there and nobody could open them.
  expect((await query(target.url, "SELECT app FROM installed_apps")).rows).toEqual([
    { app: "prm" },
  ]);

  // An incentive comes back with its payment, and its amount stays fixed.
  expect(
    (
      await query(
        target.url,
        "SELECT p.amount FROM incentive_entries e JOIN incentive_payments p ON p.id = e.payment_id",
      )
    ).rows,
  ).toEqual([{ amount: "50.250000" }]);
  await expect(query(target.url, "UPDATE incentive_entries SET amount = 1")).rejects.toThrow(
    "cannot be changed",
  );

  // The bytes and the sealed secret open through the application's own code.
  const body = await openContentBlob(
    first.ctx,
    new LocalDiskBlobStore(target.roots.attachments),
    blobId,
  );
  expect(await new Response(body).text()).toBe("document text");
  expect(await readFile(path.join(target.roots.backups, org(), ARCHIVE, "1.zip"), "utf8")).toBe(
    "archive",
  );
  const { id, secret } = (await query(target.url, "SELECT id, secret FROM connections")).rows[0];
  expect(
    loadSecretBoxFromEnv(env).open(secret, { organizationId: org(), purpose: `connection:${id}` }),
  ).toBe("sealed-value");

  // A backup of a restored installation has the same content.
  const untouched = emptyTarget();
  await restore(backup.folder, untouched);
  const again = await backupInstallation({
    to: path.join(folder, "again"),
    databaseUrl: untouched.url,
    roots: untouched.roots,
    env,
  });
  const content = (tables: typeof backup.manifest.tables) =>
    tables.map((t) => [t.name, t.rows, t.digest]);
  expect(content(again.manifest.tables)).toEqual(content(backup.manifest.tables));
  expect(again.manifest.files).toEqual(backup.manifest.files);
}, 120_000);

it("refuses a target with data, and sets it aside when told", async () => {
  const target = emptyTarget();
  await restore(backup.folder, target);
  await query(target.url, "UPDATE organizations SET name = 'mine'");
  await expect(restore(backup.folder, target)).rejects.toThrow("The target is not empty");
  expect((await query(target.url, "SELECT DISTINCT name FROM organizations")).rows).toEqual([
    { name: "mine" },
  ]);

  const client = new pg.Client({ connectionString: target.url });
  await client.connect();
  await expect(restore(backup.folder, target, { replace: true })).rejects.toThrow("in use");
  await client.end();

  const { setAside } = await restore(backup.folder, target, { replace: true });
  const former = setAside.find((name) => name.startsWith("database "))?.slice("database ".length);
  expect(
    (await query(withDatabase(admin, former ?? ""), "SELECT DISTINCT name FROM organizations"))
      .rows,
  ).toEqual([{ name: "mine" }]);
  expect(
    (await query(target.url, "SELECT 1 FROM organizations WHERE name = 'mine'")).rowCount,
  ).toBe(0);
  const aside = setAside.find((name) => name.includes("attachments")) ?? "";
  expect(await readFile(path.join(aside, org(), blobId), "utf8")).toBe("document text");
  expect(await readFile(path.join(target.roots.attachments, org(), blobId), "utf8")).toBe(
    "document text",
  );
}, 120_000);

it("refuses a damaged or unfinished backup and other keys, and leaves nothing behind", async () => {
  const table = backup.manifest.tables.find(({ name }) => name === "record_store_entries");
  const rows = table?.file.path ?? "";
  const file = `files/attachments/${org()}/${blobId}`;
  const damage: [string, (copy: string) => Promise<unknown>][] = [
    [
      `${rows} has the wrong checksum`,
      async (copy) => {
        const bytes = await readFile(path.join(copy, rows));
        bytes[bytes.length >> 1] = (bytes[bytes.length >> 1] ?? 0) ^ 1;
        await writeFile(path.join(copy, rows), bytes);
      },
    ],
    [`${file} has the wrong size`, (copy) => writeFile(path.join(copy, file), "document")],
    [`${file} is missing`, (copy) => rm(path.join(copy, file))],
    [
      "was changed after the backup was made",
      async (copy) => {
        const text = await readFile(path.join(copy, MANIFEST), "utf8");
        await writeFile(path.join(copy, MANIFEST), text.replace('"rows": 1', '"rows": 2'));
      },
    ],
    ["holds no finished backup", (copy) => rm(path.join(copy, "manifest.sha256"))],
  ];
  const target = emptyTarget();
  for (const [message, spoil] of damage) {
    const copy = path.join(folder, "damaged");
    await cp(backup.folder, copy, { recursive: true });
    await spoil(copy);
    await expect(restore(copy, target), message).rejects.toThrow(message);
    await rm(copy, { recursive: true });
  }
  const other = { ...env, SECRET_BOX_KEYS: `new:${randomBytes(32).toString("base64")}` };
  await expect(restore(backup.folder, target, { env: other })).rejects.toThrow(
    "SECRET_BOX_KEYS (old), SECRET_BOX_KEYS (new)",
  );
  expect(await databasesLike(target.name)).toEqual([]);
  expect(await databasesLike("crm_restoring_%")).toEqual([]);
  await expect(stat(target.roots.attachments)).rejects.toThrow("ENOENT");

  const { lostKeys } = await restore(backup.folder, target, { env: other, withoutKeys: true });
  expect(lostKeys).toHaveLength(2);
}, 120_000);
