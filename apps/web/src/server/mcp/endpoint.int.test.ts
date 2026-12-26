import { createHash, randomBytes } from "node:crypto";
import type { OrgContext } from "@crm/core";
import { cloneProfile, listProfiles, updateProfile } from "@crm/core/access";
import { flushApiUsage, readApiUsage } from "@crm/core/api-usage";
import {
  complianceSettings,
  healthSettings,
  saveComplianceSettings,
  saveHealthSettings,
  setStopped,
} from "@crm/core/compliance";
import { NO_HEALTH } from "@crm/core/compliance/model";
import { addTestFields, fieldBase } from "@crm/core/customization/test-fields";
import {
  grantCode,
  MCP_SCOPES,
  MCP_SERVERS,
  registerClient,
  revokeToken,
  saveServerAudience,
  tradeCode,
} from "@crm/core/mcp";
import { callLimit, MCP_LIMITS } from "@crm/core/mcp/limits";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { english, turkish } from "@/i18n/catalogs";
import { getRecordLinks, getRecordService } from "@/lib/records";
import { answerMcp, appOrigin, REQUEST_LIMIT } from "./endpoint";
import { toolsOf } from "./servers";
import { askServer, connectClient } from "./test-client";

const SERVER = "crm-data-insights";
const REDIRECT = "https://client.example/cb";
/** Long enough not to turn up in an id or a time by chance. */
const PULSE = 61_006_100;

const clientOf = (name: string) => registerClient({ client_name: name, redirect_uris: [REDIRECT] });

async function connect(ctx: OrgContext, client = clientOf("Test client")): Promise<string> {
  if (!client) throw new Error("not registered");
  const verifier = randomBytes(32).toString("base64url");
  const code = await grantCode(ctx, {
    ...{ server: SERVER, client, scopes: [MCP_SCOPES.read], redirectUri: REDIRECT },
    challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  const tokens = await tradeCode({
    ...{ code, verifier, clientId: client.id, redirectUri: REDIRECT, origin: appOrigin() },
  });
  if ("error" in tokens) throw new Error(tokens.error);
  return tokens.access;
}

const send = (
  token: string | null,
  message: unknown,
  { orgSlug = "", server = SERVER, headers = {} as Record<string, string>, method = "POST" } = {},
) =>
  answerMcp(
    new Request(`${appOrigin()}/mcp/${orgSlug}/${server}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      ...(method === "POST"
        ? { body: typeof message === "string" ? message : JSON.stringify(message) }
        : {}),
    }),
    { orgSlug, server },
  );
/** The message of an answer. Clients of older versions get it as the one event of a stream. */
async function messageOf(response: Response) {
  const text = await response.text();
  return JSON.parse(/^data: (.+)$/m.exec(text)?.[1] ?? text);
}
const rpc = (method: string, params: object = {}) => ({ jsonrpc: "2.0", id: 1, method, params });

let org: Awaited<ReturnType<typeof createTestOrganization>>;
let ctx: OrgContext;
let admin: string;
/** With the right to MCP, but no more than the own records. */
let member: { ctx: OrgContext; token: string };
let account: string;
let free: string;
let silent: string;

/** What a tool answers, or the words of its refusal. */
async function call(name: string, input: object = {}, token = admin) {
  const response = await send(token, rpc("tools/call", { name, arguments: input }), {
    orgSlug: ctx.orgSlug,
  });
  expect(response.status).toBe(200);
  const { result, error } = await messageOf(response);
  if (error) throw new Error(error.message);
  const { text } = result.content[0];
  return result.isError ? { refused: text as string } : JSON.parse(text);
}

beforeAll(async () => {
  org = await createTestOrganization();
  ctx = org.ctx;
  const records = getRecordService(ctx);
  account = (await records.create("Accounts", { Account_Name: "Example Ltd" })).id;
  await addTestFields(ctx, "Leads", [
    { ...fieldBase, apiName: "Pulse", label: "Pulse", dataType: "integer", health: true },
  ]);
  const standard = (await listProfiles(ctx)).find((row) => row.kind === "standard");
  const profile = await cloneProfile(ctx, { sourceProfileId: standard?.id as string, name: "M" });
  const { permissions } = profile;
  await updateProfile(ctx, {
    profileId: profile.id,
    permissions: {
      ...permissions,
      features: { ...permissions.features, mcp: { getData: true, executeActions: false } },
    },
  });
  const added = await addAccessTestMember(ctx, { profile: profile.id });
  member = { ctx: added.ctx, token: await connect(added.ctx) };
  const lead = async (Last_Name: string, Owner: string) =>
    (await records.create("Leads", { Last_Name, Company: "Example", Pulse: PULSE, Owner })).id;
  free = await lead("Free", member.ctx.userId);
  silent = await lead("Silent", ctx.userId);
  for (const Last_Name of ["Ada", "Bora", "Can"])
    await records.create("Contacts", {
      Last_Name,
      Account_Name: { module: "Accounts", id: account },
    });
  admin = await connect(ctx);
}, 120_000);

describe("the door of an MCP server", () => {
  const list = rpc("tools/list");
  const at = () => ({ orgSlug: ctx.orgSlug });

  it("lists the tools of the server for a valid token", async () => {
    const response = await send(admin, list, at());
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const { result } = await messageOf(response);
    expect(result.tools.map(({ name }: { name: string }) => name)).toEqual(
      toolsOf(SERVER).map(({ name }) => name),
    );
    for (const tool of result.tools) {
      expect(tool.inputSchema.additionalProperties, tool.name).toBe(false);
      expect(tool.annotations.readOnlyHint, tool.name).toBe(true);
    }
  });

  it("tells a client without a valid token where to sign in", async () => {
    for (const token of [null, "wrong"]) {
      const response = await send(token, list, at());
      expect(response.status).toBe(401);
      expect(response.headers.get("WWW-Authenticate")).toContain(
        `resource_metadata="${appOrigin()}/.well-known/oauth-protected-resource/mcp/${ctx.orgSlug}/${SERVER}"`,
      );
    }
  });

  it("takes a token only in its own organization and server", async () => {
    const other = await createTestOrganization();
    expect((await send(admin, list, { orgSlug: other.ctx.orgSlug })).status).toBe(401);
    expect((await send(await connect(other.ctx), list, at())).status).toBe(401);
    expect((await send(admin, list, { ...at(), server: "crm-automation" })).status).toBe(401);
    expect((await send(admin, list, { ...at(), server: "crm-nothing" })).status).toBe(404);
  });

  it("refuses other origins, methods, sizes and lists of requests", async () => {
    const from = (Origin: string) => send(admin, list, { ...at(), headers: { Origin } });
    expect((await from("https://evil.example")).status).toBe(403);
    expect((await from("null")).status).toBe(403);
    expect((await from(appOrigin())).status).toBe(200);
    expect((await send(admin, null, { ...at(), method: "GET" })).status).toBe(405);
    expect((await send(admin, "x".repeat(REQUEST_LIMIT + 1), at())).status).toBe(413);
    expect((await send(admin, "{", at())).status).toBe(400);
    expect((await send(admin, [list, list], at())).status).toBe(400);
    expect((await send(admin, rpc("subscriptions/listen"), at())).status).toBe(404);
  });

  it("asks for the right of the profile and the access list on every request", async () => {
    const without = await addAccessTestMember(ctx, {});
    expect((await send(await connect(without.ctx), list, at())).status).toBe(403);
    expect((await send(member.token, list, at())).status).toBe(200);
    await saveServerAudience(ctx, SERVER, [{ kind: "user", id: ctx.userId }]);
    expect((await send(member.token, list, at())).status).toBe(403);
    expect((await send(admin, list, at())).status).toBe(200);
    await saveServerAudience(ctx, SERVER, null);
    expect((await send(member.token, list, at())).status).toBe(200);
  });

  it("counts each call of a tool, without what was asked or answered", async () => {
    await call("searchRecords", { text: "Confidential words" });
    await flushApiUsage();
    const usage = JSON.stringify(await readApiUsage(ctx, 24));
    expect(usage).toContain(`/mcp/${ctx.orgSlug}/${SERVER}/searchRecords`);
    expect(usage).not.toContain("Confidential");
  });

  it("groups OAuth calls by client across grants and keeps the name after removal", async () => {
    const client = clientOf("Inventory connector");
    if (!client) throw new Error("Missing client");
    const [one, two] = await Promise.all([connect(ctx, client), connect(member.ctx, client)]);
    await call("searchRecords", { text: "Example" }, one);
    await call("searchRecords", { text: "Example" }, two);

    // Disconnect both grants before the counters are read. The label comes from the call.
    await revokeToken(one, client.id);
    await revokeToken(two, client.id);
    expect((await send(one, list, at())).status).toBe(401);
    const { rows } = await readApiUsage(ctx, 24);
    const counted = rows.filter(({ applicationName }) => applicationName === client.name);
    expect(new Set(counted.map(({ applicationId }) => applicationId)).size).toBe(1);
    expect(counted.map(({ userId }) => userId).sort()).toEqual(
      [ctx.userId, member.ctx.userId].sort(),
    );
    expect(counted.reduce((sum, row) => sum + row.done + row.failed, 0)).toBe(2);
  });

  it("counts a call that the schema of its input refuses", async () => {
    const failed = async () => {
      const { rows } = await readApiUsage(ctx, 24);
      return rows.find(({ route }) => route.endsWith("/getCustomViews"))?.failed ?? 0;
    };
    const before = await failed();
    for (const input of [{ modul: "Leads" }, { module: 5 }])
      expect(await call("getCustomViews", input).catch(() => "refused")).toBeDefined();
    expect(await failed()).toBe(before + 2);
  });

  it("tells a client that calls without end when to go on", async () => {
    const busy = await addAccessTestMember(ctx, {});
    const token = await connect(busy.ctx);
    for (let made = 0; made < MCP_LIMITS.calls; made++) callLimit(busy.ctx);
    const refused = await send(token, list, at());
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await refused.json()).error.message).toMatch(/Wait \d+ seconds/);
    expect((await send(admin, list, at())).status).toBe(200);
  });
});

describe("the tools", () => {
  it("tell which stages of a deal are open", async () => {
    const { fields } = await call("getFields", { module: "Deals", fields: ["Stage"] });
    expect(fields[0].options).toContainEqual({ value: "Qualification", category: "Open" });
    expect(fields[0].options).toContainEqual({ value: "Closed Lost", category: "Closed Lost" });
  });

  it("name the person, the day and the modules", async () => {
    const answer = await call("getModules");
    expect(answer.user.id).toBe(ctx.userId);
    expect(answer.today).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(answer.modules.map(({ module }: { module: string }) => module)).toEqual(
      expect.arrayContaining(["Leads", "Accounts", "Contacts", "Deals", "Tasks"]),
    );
  });

  it("describe the fields of a module", async () => {
    const { fields } = await call("getFields", { module: "Contacts" });
    const named = (name: string) => fields.find(({ field }: { field: string }) => field === name);
    expect(named("Last_Name")).toMatchObject({ required: true });
    expect(named("Account_Name")).toMatchObject({ type: "lookup", leads_to: ["Accounts"] });
    expect(await call("getFields", { module: "Nothing" })).toEqual({
      refused: expect.stringContaining("getModules"),
    });
  });

  it("list, sort, page and count records", async () => {
    const input = {
      module: "Contacts",
      filters: [{ field: "Account_Name", operator: "equal", value: account }],
    };
    const first = await call("getRecords", {
      ...{ ...input, fields: ["Last_Name", "Account_Name"], per_page: 10 },
      ...{ sort_by: "Last_Name", sort_order: "desc" },
    });
    expect(first.records.map((record: { Last_Name: string }) => record.Last_Name)).toEqual([
      "Can",
      "Bora",
      "Ada",
    ]);
    expect(first.records[0].Account_Name).toEqual({ id: account, name: "Example Ltd" });
    expect(await call("getRecordCount", input)).toEqual({ module: "Contacts", count: 3 });
    const one = { field: "Last_Name", operator: "equal", value: ["Ada", "Can"] };
    expect(await call("getRecordCount", { module: "Contacts", filters: [one] })).toMatchObject({
      count: 2,
    });
  });

  it("say what is wrong with a call, so that the next one can be right", async () => {
    const wrong = { module: "Contacts", filters: [{ field: "Nope", operator: "equal", value: 1 }] };
    expect((await call("getRecords", wrong)).refused).toContain('no field "Nope"');
    expect((await call("getRecords", { module: "Contacts", fields: ["Nope"] })).refused).toContain(
      "getFields",
    );
    expect(
      (await call("executeCOQLQuery", { query: "SELECT Nope FROM Contacts" })).refused,
    ).toContain("Nope");
    expect((await call("getRecord", { module: "Contacts", id: "1" })).refused).toBeTruthy();
    expect(
      (await call("getRecord", { module: "Contacts", id: account, extra: 1 })).refused,
    ).toMatch(/extra/);
  });

  it("answer queries with groups and fields of related records", async () => {
    const query = `SELECT Account_Name.Account_Name, COUNT(*) AS people FROM Contacts
      WHERE Account_Name = '${account}' GROUP BY Account_Name.Account_Name`;
    const { columns, rows } = await call("executeCOQLQuery", { query });
    expect(columns).toHaveLength(2);
    expect(rows).toEqual([["Example Ltd", 3]]);
  });

  it("find records by a text", async () => {
    const { results } = await call("searchRecords", { text: "Bora" });
    expect(results).toEqual([
      { module: "Contacts", found: 1, records: [{ id: expect.any(String), name: "Bora" }] },
    ]);
  });

  it("count and list what belongs to a record, by lookups and by joining lists", async () => {
    const product = await getRecordService(ctx).create("Products", { Product_Name: "Thing" });
    await getRecordLinks(ctx).add("Leads", free, "Products", [product.id]);
    const related = await call("getRelatedRecordsCount", { module: "Accounts", id: account });
    expect(related.related).toEqual([
      expect.objectContaining({ relation: "Contacts.Account_Name", count: 3 }),
    ]);
    const people = await call("getRelatedRecords", {
      ...{ module: "Accounts", id: account, relation: "Contacts.Account_Name" },
      ...{ fields: ["Last_Name"], per_page: 10 },
    });
    expect(people.records).toHaveLength(3);
    const things = await call("getRelatedRecords", {
      ...{ module: "Leads", id: free, relation: "Products" },
    });
    expect(things.records).toEqual([expect.objectContaining({ id: product.id })]);
    const wrong = { module: "Accounts", id: account, relation: "Nope" };
    expect((await call("getRelatedRecords", wrong)).refused).toContain("Contacts.Account_Name");
  });

  it("count and list the converted leads of what they became", async () => {
    const records = getRecordService(ctx);
    const lead = await records.create("Leads", { Last_Name: "Became", Company: "Example" });
    await records.convertLead(lead.id, { contact: { create: { Last_Name: "Became" } } });
    const { fields } = await records.get("Leads", lead.id);
    const contact = (fields.Converted_Contact as { id: string }).id;
    const relation = "Leads.Converted_Contact";
    const { related } = await call("getRelatedRecordsCount", { module: "Contacts", id: contact });
    expect(related).toContainEqual(expect.objectContaining({ relation, count: 1 }));
    const listed = await call("getRelatedRecords", { module: "Contacts", id: contact, relation });
    expect(listed.records).toEqual([expect.objectContaining({ id: lead.id })]);
  });

  it("compare days with every operator, and name the filter that does not fit", async () => {
    const deals = getRecordService(ctx);
    for (const day of ["2031-03-01", "2031-03-02", "2031-03-03"])
      await deals.create("Deals", {
        ...{ Deal_Name: day, Closing_Date: day, Stage: "Qualification" },
        Account_Name: { module: "Accounts", id: account },
      });
    const count = (operator: string, value: unknown, field = "Closing_Date") =>
      call("getRecordCount", {
        module: "Deals",
        filters: [
          { field: "Closing_Date", operator: "between", value: ["2031-03-01", "2031-03-31"] },
          { field, operator, value },
        ],
      });
    const fitting = { less_than: 1, less_equal: 2, equal: 1, greater_equal: 2, greater_than: 1 };
    for (const [operator, expected] of Object.entries(fitting))
      expect((await count(operator, "2031-03-02")).count, operator).toBe(expected);
    expect((await count("greater_equal", "yesterday")).refused).toMatch(/Closing_Date.*YYYY-MM-DD/);
    expect((await count("contains", "5", "Amount")).refused).toMatch(/Amount.*a number/);
  });

  it("refuse more values in the filters than a call may compare", async () => {
    const filters = (size: number) => [
      { field: "Last_Name", operator: "equal", value: Array(100).fill("a") },
      { field: "Last_Name", operator: "contains", value: Array(size).fill("b") },
    ];
    const count = (size: number) =>
      call("getRecordCount", { module: "Contacts", filters: filters(size) });
    expect(await count(100)).toHaveProperty("count");
    const over = { module: "Contacts", filters: [...filters(100), ...filters(1).slice(1)] };
    expect((await call("getRecordCount", over)).refused).toContain("201 values");
    expect((await call("getRecords", over)).refused).toContain("201 values");
  });

  it("list the custom views", async () => {
    const { views } = await call("getCustomViews", { module: "Leads" });
    expect(views.length).toBeGreaterThan(1);
    expect(await call("getRecordCount", { module: "Leads", view: views[0].view })).toHaveProperty(
      "count",
    );
  });

  it("cut a page that is too long at a whole record and say how to go on", async () => {
    const records = getRecordService(ctx);
    const Description = "x".repeat(1_900);
    for (let index = 0; index < 20; index++)
      await records.create("Vendors", { Vendor_Name: `Long ${index}`, Description });
    // The same long text eight times over, as many columns of an organization would be.
    const columns = Array.from({ length: 8 }, (_, index) => `Description AS d${index}`).join();
    const answer = await call("executeCOQLQuery", {
      query: `SELECT ${columns} FROM Vendors WHERE Vendor_Name LIKE 'Long%'`,
    });
    expect(answer.rows.length).toBeGreaterThan(5);
    expect(answer.rows.length).toBeLessThan(20);
    expect(answer.more).toBe(true);
    expect(JSON.stringify(answer).length).toBeLessThan(60_000);
  });
});

describe("what a person may not see", () => {
  const newest = { sort_by: "Created_Time", sort_order: "desc", per_page: 10 };
  const leads = async (token: string) =>
    (
      await call("getRecords", { module: "Leads", fields: ["Last_Name"], ...newest }, token)
    ).records.map((record: { Last_Name: string }) => record.Last_Name);

  it("is missing in every tool: records of others", async () => {
    const own = await leads(member.token);
    const all = await leads(admin);
    expect(all).toEqual(expect.arrayContaining(["Free", "Silent"]));
    expect(own).toContain("Free");
    // The answer is that of the service behind the pages, whatever the organization shares.
    const seen = await getRecordService(member.ctx)
      .get("Leads", silent)
      .then(
        () => true,
        () => false,
      );
    expect(own.includes("Silent")).toBe(seen);
    expect(
      "refused" in (await call("getRecord", { module: "Leads", id: silent }, member.token)),
    ).toBe(!seen);
  });

  it("is missing in every tool: health fields and stopped records", async () => {
    const answers = async () =>
      JSON.stringify([
        await call("getRecord", { module: "Leads", id: free }),
        await call("getRecords", { module: "Leads", fields: ["Last_Name", "Pulse"], ...newest }),
        await call("executeCOQLQuery", {
          query: "SELECT Last_Name, Pulse FROM Leads WHERE Last_Name = 'Free'",
        }),
      ]);
    expect(await answers()).toContain(String(PULSE));
    const { revision: _, ...off } = NO_HEALTH;
    await saveHealthSettings(
      ctx,
      { ...off, enabled: true, api: true },
      (await healthSettings(ctx)).revision,
    );
    expect(await answers()).not.toContain(String(PULSE));
    const { revision, ...compliance } = await complianceSettings(ctx);
    await saveComplianceSettings(
      ctx,
      { ...compliance, enabled: true, modules: ["Leads"] },
      revision,
    );
    await setStopped(ctx, "Leads", silent, true);
    expect(await call("getRecord", { module: "Leads", id: silent })).toHaveProperty("refused");
    expect(await leads(admin)).not.toContain("Silent");
    const { rows } = await call("executeCOQLQuery", {
      query: "SELECT Last_Name FROM Leads WHERE Last_Name IN ('Free', 'Silent')",
    });
    expect(rows).toEqual([["Free"]]);
  });
});

describe("the list of servers", () => {
  // The list stands in the context of a model as long as a client is connected.
  it.each(MCP_SERVERS.filter(({ available }) => available).map(({ name }) => name))(
    "%s has a list of tools that is short enough",
    async (server) => {
      const token = await connectClient(ctx, server, [MCP_SCOPES.read, MCP_SCOPES.execute]);
      const answer = await askServer({ orgSlug: ctx.orgSlug, server, token }, "tools/list");
      const { tools } = answer.message.result as { tools: { name: string }[] };
      for (const tool of tools) expect(JSON.stringify(tool).length, tool.name).toBeLessThan(5_000);
      expect(JSON.stringify(tools).length, "all").toBeLessThan(27_000);
    },
  );

  it("offers exactly the servers that have tools", () => {
    for (const { name, key, available, access } of MCP_SERVERS) {
      expect(toolsOf(name).length > 0, name).toBe(available);
      for (const tool of toolsOf(name)) expect(access, tool.name).toContain(tool.access);
      for (const { mcp } of [english, turkish]) {
        expect("about" in mcp.servers[key], `${key}: text for people`).toBe(available);
        for (const tool of toolsOf(name))
          expect({ ...mcp.tools, ...mcp.builder }).toHaveProperty(tool.name);
      }
    }
  });
});
