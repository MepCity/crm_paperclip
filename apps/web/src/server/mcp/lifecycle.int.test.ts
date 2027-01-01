import { randomUUID } from "node:crypto";
import { type OrgContext, requireOrgContext } from "@crm/core";
import { LocalDiskBlobStore } from "@crm/core/attachments";
import { complianceSettings, erasePerson, saveComplianceSettings } from "@crm/core/compliance";
import { MCP_SCOPES, saveServerAudience, serverAudiences } from "@crm/core/mcp";
import { createRecordPersistence, installRecordPersistence } from "@crm/core/records/persistence";
import { createSandbox } from "@crm/core/sandbox";
import { createTestOrganization } from "@crm/core/testing";
import { closeDb, createDb, type Database, sql } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { workflowMailLimits } from "@/server/mail/workflow";
import { askServer, connectClient } from "./test-client";

const SERVER = "crm-data-operations";
const BOTH = [MCP_SCOPES.read, MCP_SCOPES.execute];
const TABLES = ["mcp_servers", "mcp_grants", "mcp_tokens", "mcp_request_keys"] as const;

let db: Database;
let owner: Database;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  owner = createDb(url.toString());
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
  for (const one of [db, owner]) if (one) await closeDb(one);
});

/** How many rows of an organization each table of the servers holds. */
const held = async (orgId: string) =>
  Object.fromEntries(
    await Promise.all(
      TABLES.map(async (table) => {
        const { rows } = await owner.execute(
          sql`SELECT count(*)::int AS count FROM ${sql.identifier(table)}
              WHERE organization_id = ${orgId}`,
        );
        return [table, Number(rows[0]?.count)] as const;
      }),
    ),
  );
const NOTHING = { mcp_servers: 0, mcp_grants: 0, mcp_tokens: 0, mcp_request_keys: 0 };

/** An organization with an access list, a connection and a record made through it. */
async function used() {
  const { ctx, admin } = await createTestOrganization();
  await saveServerAudience(ctx, SERVER, [{ kind: "user", id: ctx.userId }]);
  const token = await connectClient(ctx, SERVER, BOTH);
  const ask = (name: string, input: object, orgSlug = ctx.orgSlug) =>
    askServer({ orgSlug, server: SERVER, token }, "tools/call", { name, arguments: input });
  const input = {
    ...{ module: "Contacts", request_key: randomUUID() },
    records: [{ Last_Name: "Forgettable", Email: "forget@person.test" }],
  };
  const { message } = await ask("createRecords", input);
  const { id } = JSON.parse(message.result.content[0].text).results[0];
  expect(await held(ctx.orgId)).toEqual({
    ...{ mcp_servers: 1, mcp_grants: 1, mcp_tokens: 3, mcp_request_keys: 1 },
  });
  return { ctx, headers: admin.headers, ask, input, id: id as string };
}

it("go with their organization, and with it alone", async () => {
  const [going, staying] = [await used(), await used()];
  await owner.execute(sql`DELETE FROM organizations WHERE id = ${going.ctx.orgId}`);
  expect(await held(going.ctx.orgId)).toEqual(NOTHING);
  expect((await going.ask("getModules", {})).status).toBe(401);
  expect((await staying.ask("getModules", {})).status).toBe(200);
});

it("stay in production when a sandbox is made", async () => {
  const { ctx, headers, ask } = await used();
  const sandbox = await createSandbox(ctx, {
    ...{ name: "Trial", description: "", address: "trial", kind: "configuration", pages: null },
    ...{ modules: [], recordLimit: 100, userIds: [ctx.userId] },
  });
  const inside: OrgContext = await requireOrgContext(headers, sandbox.slug);
  expect(await held(inside.orgId)).toEqual(NOTHING);
  expect((await serverAudiences(inside)).get(SERVER) ?? null).toBeNull();
  expect(await workflowMailLimits(inside, "Leads")).toEqual(["sandbox"]);
  // The token of production opens no sandbox, and the other way round.
  expect((await ask("getModules", {}, sandbox.slug)).status).toBe(401);
  const token = await connectClient(inside, SERVER, BOTH);
  const open = async (orgSlug: string) =>
    (await askServer({ orgSlug, server: SERVER, token }, "tools/list")).status;
  expect(await open(sandbox.slug)).toBe(200);
  expect(await open(ctx.orgSlug)).toBe(401);
});

it("bring nobody back who was erased", async () => {
  const { ctx, ask, input, id } = await used();
  const { revision, ...settings } = await complianceSettings(ctx);
  const changed = { ...settings, enabled: true, modules: ["Contacts"] };
  await saveComplianceSettings(ctx, changed, revision);
  await erasePerson(ctx, new LocalDiskBlobStore(), "Contacts", id, { block: false, expected: 1 });
  // The client goes on, but the call it repeats does not make the person again.
  const { status, message } = await ask("createRecords", input);
  expect(status).toBe(200);
  expect(message.result.isError).toBe(true);
  expect(message.result.content[0].text).toContain("has been deleted since");
  const { rows } = await owner.execute(
    sql`SELECT (SELECT string_agg(k::text, '') FROM mcp_request_keys k
          WHERE k.organization_id = ${ctx.orgId}) AS keys,
        (SELECT string_agg(g::text, '') FROM mcp_grants g
          WHERE g.organization_id = ${ctx.orgId}) AS grants`,
  );
  expect(JSON.stringify(rows)).not.toMatch(/forget/i);
});
