import { createHash, randomBytes } from "node:crypto";
import { type OrgContext, withOrg } from "@crm/core";
import { cloneProfile, listProfiles, updateProfile } from "@crm/core/access";
import {
  changeMcpServer,
  GLOBAL_MCP_SERVER,
  listConnections,
  MAX_MCP_SERVERS,
  MAX_MCP_TOOLS,
  MCP_SCOPES,
  pruneConnections,
  readMcpLogs,
  readMcpSettings,
  registerClient,
  tradeCode,
  tradeRefresh,
} from "@crm/core/mcp";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { sql } from "@crm/db";
import { expect, it } from "vitest";
import { answerAuthorization, readAuthorization } from "./authorize";
import { appOrigin } from "./endpoint";
import { toolRegistry } from "./servers";
import { askServer, connectClient } from "./test-client";

const knownTools = new Set(toolRegistry.keys());
const scopes = [MCP_SCOPES.read, MCP_SCOPES.execute];
const operations = "crm-data-operations";
const change = (ctx: OrgContext, input: Parameters<typeof changeMcpServer>[1]) =>
  changeMcpServer(ctx, input, { knownTools });

async function create(ctx: OrgContext) {
  const id = await change(ctx, {
    kind: "create",
    name: "Record lookup",
    description: "",
    tools: ["getModules", "getRecords"],
    audience: null,
  });
  const server = await readMcpSettings(ctx, id);
  if (!server) throw new Error("missing server");
  return server;
}

const call = (ctx: OrgContext, server: string, token: string, name: string, args: object = {}) =>
  askServer({ orgSlug: ctx.orgSlug, server, token }, "tools/call", { name, arguments: args });
const tools = (ctx: OrgContext, server: string, token: string) =>
  askServer({ orgSlug: ctx.orgSlug, server, token }, "tools/list");

it("applies access and tool removals immediately and revokes connections on disabling, rotating and deleting", async () => {
  const { ctx } = await createTestOrganization();
  const server = await create(ctx);
  const { id, resource } = server;
  const member = await addAccessTestMember(ctx, { profile: "administrator" });
  const token = await connectClient(member.ctx, resource, scopes);
  expect((await call(ctx, resource, token, "getModules")).message.result.isError).toBeFalsy();

  await change(ctx, { kind: "access", id, audience: [{ kind: "user", id: ctx.userId }] });
  expect((await call(ctx, resource, token, "getModules")).status).toBe(403);
  await change(ctx, { kind: "access", id, audience: null });

  await change(ctx, { kind: "tools", id, tools: ["getRecords"] });
  expect(
    (await tools(ctx, resource, token)).message.result.tools.map(
      ({ name }: { name: string }) => name,
    ),
  ).toEqual(["getRecords"]);
  const removed = (await call(ctx, resource, token, "getModules")).message;
  expect(Boolean(removed.error || removed.result?.isError)).toBe(true);

  await change(ctx, { kind: "disable", id });
  expect((await tools(ctx, resource, token)).status).toBe(404);
  await change(ctx, { kind: "enable", id });
  expect((await tools(ctx, resource, token)).status).toBe(401);
  const next = await connectClient(ctx, resource, scopes);
  await change(ctx, { kind: "regenerate", id });
  const replacement = (await readMcpSettings(ctx, id))?.resource ?? "";
  expect(replacement).toMatch(/^custom_[\w-]{43}$/);
  expect(replacement).not.toBe(resource);
  expect((await tools(ctx, resource, next)).status).toBe(404);
  expect((await tools(ctx, replacement, next)).status).toBe(401);
  expect(
    (await tools(ctx, replacement, await connectClient(ctx, replacement, scopes))).status,
  ).toBe(200);
  await change(ctx, { kind: "delete", id });
  expect((await tools(ctx, replacement, next)).status).toBe(404);
  expect((await readMcpLogs(ctx, id, {})).rows).toEqual([]);
  const { rows } = await withOrg(ctx, (tx) =>
    tx.execute(sql`
    SELECT action FROM audit_log WHERE organization_id = ${ctx.orgId} AND area = 'mcp_servers' AND target_id = ${id}
  `),
  );
  expect(rows.map(({ action }) => action)).toEqual(
    expect.arrayContaining(["created", "updated", "activated", "deactivated", "deleted"]),
  );
});

it("isolates custom servers and keeps fixed servers configurable and restorable", async () => {
  const { ctx } = await createTestOrganization();
  const { ctx: other } = await createTestOrganization();
  const { resource, id } = await create(ctx);
  const token = await connectClient(ctx, resource, scopes);
  expect(await readMcpSettings(other, id)).toBeNull();
  expect((await tools(other, resource, token)).status).toBe(404);
  await expect(change(other, { kind: "delete", id })).rejects.toMatchObject({ code: "not_found" });
  await expect(change(ctx, { kind: "delete", id: operations })).rejects.toMatchObject({
    code: "not_found",
  });
  await expect(
    change(ctx, { kind: "tools", id: GLOBAL_MCP_SERVER, tools: [] }),
  ).rejects.toMatchObject({ code: "not_found" });
  await expect(
    change(ctx, {
      kind: "create",
      name: operations.toUpperCase(),
      description: "",
      tools: [],
      audience: null,
    }),
  ).rejects.toMatchObject({ code: "conflict" });
  await expect(
    change(ctx, {
      kind: "create",
      name: "record lookup",
      description: "",
      tools: [],
      audience: null,
    }),
  ).rejects.toMatchObject({ code: "conflict" });

  const builtInToken = await connectClient(ctx, operations, scopes);
  await change(ctx, { kind: "tools", id: operations, tools: ["getModules"] });
  expect((await tools(ctx, operations, builtInToken)).message.result.tools).toHaveLength(1);
  await change(ctx, { kind: "restore", id: operations });
  expect((await tools(ctx, operations, builtInToken)).message.result.tools.length).toBeGreaterThan(
    1,
  );
  await change(ctx, { kind: "regenerate", id: operations });
  const rotated = (await readMcpSettings(ctx, operations))?.resource ?? "";
  expect((await tools(ctx, operations, builtInToken)).status).toBe(404);
  expect((await tools(ctx, rotated, builtInToken)).status).toBe(401);
  await change(ctx, { kind: "restore", id: operations });
  expect((await readMcpSettings(ctx, operations))?.resource).toBe(rotated);
});

it("enforces separate management rights and the server and tool limits", async () => {
  const { ctx } = await createTestOrganization();
  const source = (await listProfiles(ctx)).find(({ kind }) => kind === "standard");
  if (!source) throw new Error("missing standard profile");
  const profile = await cloneProfile(ctx, {
    sourceProfileId: source.id,
    name: "Access configuration",
  });
  profile.permissions.admin.userManagement = true;
  await updateProfile(ctx, { profileId: profile.id, permissions: profile.permissions });
  const member = await addAccessTestMember(ctx, { profile: profile.id });
  await expect(create(member.ctx)).rejects.toMatchObject({ code: "permission_denied" });

  const checkedTools = Array.from({ length: MAX_MCP_TOOLS + 1 }, (_, index) => `tool${index}`);
  const input = { kind: "create" as const, name: "Limit", description: "", audience: null };
  const options = { knownTools: new Set(checkedTools) };
  await expect(
    changeMcpServer(ctx, { ...input, tools: checkedTools }, options),
  ).rejects.toMatchObject({ code: "validation" });
  const delegated = await cloneProfile(ctx, {
    sourceProfileId: source.id,
    name: "Server configuration",
  });
  delegated.permissions.admin.manageMcpServers = true;
  await updateProfile(ctx, { profileId: delegated.id, permissions: delegated.permissions });
  const manager = await addAccessTestMember(ctx, { profile: delegated.id });
  const id = await changeMcpServer(
    manager.ctx,
    { ...input, tools: checkedTools.slice(0, MAX_MCP_TOOLS) },
    options,
  );
  expect((await readMcpSettings(ctx, id))?.tools).toHaveLength(MAX_MCP_TOOLS);

  await withOrg(ctx, (tx) =>
    tx.execute(sql`
    INSERT INTO mcp_servers (organization_id, server, display_name, resource, tools, created_at)
    SELECT ${ctx.orgId}, 'own_seed-' || n, 'Server ' || n, 'custom_' || lpad(n::text, 43, '0'), '[]', now()
    FROM generate_series(1, ${MAX_MCP_SERVERS - 2}::int) AS n
  `),
  );
  const attempts = await Promise.allSettled(
    ["First", "Second"].map((name) => change(ctx, { ...input, name, tools: [] })),
  );
  expect(attempts.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  const rejected = attempts.find((result) => result.status === "rejected");
  expect(rejected?.reason).toMatchObject({ code: "conflict" });
});

it("runs progressive calls through the target schema and the same consent and CRM rights", async () => {
  const { ctx } = await createTestOrganization();
  const global = GLOBAL_MCP_SERVER;
  const direct = await connectClient(ctx, operations, scopes);
  const token = await connectClient(ctx, global, scopes);
  const readOnly = await connectClient(ctx, global, [MCP_SCOPES.read]);
  const execute = (using: string, name: string, args: object = {}) =>
    call(ctx, global, using, "executeTool", { name, arguments: args });
  const text = (response: Awaited<ReturnType<typeof call>>) =>
    response.message.result.content[0].text;

  expect(
    (await tools(ctx, global, token)).message.result.tools
      .map(({ name }: { name: string }) => name)
      .sort(),
  ).toEqual(["executeTool", "getToolDetails", "searchTools"]);
  expect(text(await call(ctx, global, token, "searchTools", { query: "getModules" }))).toContain(
    "getModules",
  );
  expect(
    JSON.parse(text(await call(ctx, global, token, "getToolDetails", { names: ["getRecords"] })))
      .tools[0],
  ).toHaveProperty("inputSchema.properties.module");
  expect(text(await execute(token, "getModules"))).toContain("Leads");
  const malformed = await execute(token, "getRecords", { module: 42 });
  expect(malformed.message).toEqual(
    (await call(ctx, operations, direct, "getRecords", { module: 42 })).message,
  );
  const args = {
    module: "Leads",
    request_key: "request-example",
    records: [{ Last_Name: "Sample", Company: "Example" }],
  };
  expect((await execute(readOnly, "createRecords", args)).status).toBe(403);
  expect(
    text(await call(ctx, global, readOnly, "searchTools", { query: "createRecords" })),
  ).not.toContain("createRecords");

  const source = (await listProfiles(ctx)).find(({ kind }) => kind === "standard");
  if (!source) throw new Error("missing standard profile");
  const profile = await cloneProfile(ctx, {
    sourceProfileId: source.id,
    name: "Restricted integration",
  });
  profile.permissions.features.mcp = { getData: true, executeActions: true };
  profile.permissions.modules.Leads = { view: false, create: false, edit: false, delete: false };
  await updateProfile(ctx, { profileId: profile.id, permissions: profile.permissions });
  const { ctx: member } = await addAccessTestMember(ctx, { profile: profile.id });
  const ask = async (server: string, name: string, params: object) =>
    call(member, server, await connectClient(member, server, scopes), name, params);
  const denied = await ask(global, "executeTool", { name: "createRecords", arguments: args });
  const deniedDirect = await ask(operations, "createRecords", args);
  expect(denied.message).toEqual(deniedDirect.message);
  expect(denied.message.result.isError).toBe(true);
  expect(text(await execute(token, "createRecords", args))).toContain("created");
  expect(
    (await readMcpLogs(ctx, global, { tool: "createRecords" })).rows.map(({ code }) => code).sort(),
  ).toEqual([200, 403, 404]);
});

it("keeps a tenant's call metadata for 30 days and limits each non-administrator to their own logs", async () => {
  const { ctx } = await createTestOrganization();
  const { id, resource } = await create(ctx);
  const token = await connectClient(ctx, resource, scopes);
  await call(ctx, resource, token, "getModules");
  await call(ctx, resource, token, "getRecords", { module: false });
  await withOrg(ctx, (tx) =>
    tx.execute(sql`
    INSERT INTO mcp_call_logs (organization_id, server, tool, response_code, user_id, occurred_at, duration_ms, client_name)
    VALUES (${ctx.orgId}, ${id}, 'oldTool', 200, ${ctx.userId}, now() - interval '31 days', 4, 'Old client')
  `),
  );
  expect((await readMcpLogs(ctx, id, {})).rows.map(({ tool }) => tool).sort()).toEqual([
    "getModules",
    "getRecords",
  ]);
  expect(
    (await readMcpLogs(ctx, id, { status: "failed", tool: "getRecords", userId: ctx.userId })).rows,
  ).toEqual([expect.objectContaining({ code: 400, client: "Test client" })]);
  expect((await readMcpLogs(ctx, id, { from: "2999-01-01" })).rows).toEqual([]);
  const { ctx: member } = await addAccessTestMember(ctx);
  expect((await readMcpLogs(member, id, { userId: ctx.userId })).rows).toEqual([]);
  const { ctx: other } = await createTestOrganization();
  expect((await readMcpLogs(other, id, {})).rows).toEqual([]);
  await pruneConnections(ctx.orgId);
  const { rows } = await withOrg(ctx, (tx) =>
    tx.execute(sql`
    SELECT tool FROM mcp_call_logs WHERE organization_id = ${ctx.orgId} AND server = ${id}`),
  );
  expect(rows.map(({ tool }) => tool).sort()).toEqual(["getModules", "getRecords"]);
});

it("binds OAuth consent, tokens and connected clients to a custom server across renaming", async () => {
  const { ctx, admin } = await createTestOrganization();
  const { id, resource } = await create(ctx);
  const redirect = "https://client.example/callback";
  const client = registerClient({ client_name: "Test client", redirect_uris: [redirect] });
  if (!client) throw new Error("missing client");
  const origin = appOrigin();
  const verifier = randomBytes(32).toString("base64url");
  const query = {
    client_id: client.id,
    redirect_uri: redirect,
    response_type: "code",
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    resource: `${origin}/mcp/${ctx.orgSlug}/${resource}`,
    scope: MCP_SCOPES.read,
  };
  const consent = await readAuthorization(query, admin.user, admin.headers);
  if ("problem" in consent) throw new Error(consent.problem);
  expect(consent.server.id).toBe(id);
  const url = new URL(await answerAuthorization(consent, true));
  const tokens = await tradeCode({
    code: url.searchParams.get("code") ?? "",
    clientId: client.id,
    redirectUri: redirect,
    verifier,
    origin,
    resource: query.resource,
  });
  if ("error" in tokens) throw new Error(tokens.error);

  await change(ctx, { kind: "edit", id, name: "Renamed service", description: "", audience: null });
  expect(await listConnections(ctx)).toEqual([
    expect.objectContaining({ server: "Renamed service" }),
  ]);
  expect((await call(ctx, resource, tokens.access, "getModules")).status).toBe(200);
  await change(ctx, { kind: "regenerate", id });
  expect(await listConnections(ctx)).toEqual([]);
  expect(
    await tradeRefresh({
      refresh: tokens.refresh,
      clientId: client.id,
      origin,
      resource: query.resource,
    }),
  ).toEqual({ error: "invalid_grant" });
  expect(await readAuthorization(query, admin.user, admin.headers)).toMatchObject({
    problem: "server",
  });
});
