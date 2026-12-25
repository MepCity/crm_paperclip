import { createHash, randomBytes } from "node:crypto";
import { getSession, type OrgContext } from "@crm/core";
import { MCP_LIMITS, visitLimit } from "@crm/core/mcp/limits";
import {
  addAccessTestMember,
  createTestOrganization,
  resetAuthThrottleForTests,
} from "@crm/core/testing";
import { Pool } from "pg";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { GET as resourceMetadata } from "@/app/.well-known/oauth-protected-resource/mcp/[orgSlug]/[server]/route";
import { answerAuthorization, readAuthorization } from "./authorize";
import { answerMcp, appOrigin } from "./endpoint";
import { authorizationServer, register, revoke, token } from "./oauth";

const REDIRECT = "http://127.0.0.1:9999/cb";
let org: Awaited<ReturnType<typeof createTestOrganization>>;
let ctx: OrgContext;
let clientId: string;

const post = (body: BodyInit, type?: string) =>
  new Request(`${appOrigin()}/api/oauth/x`, {
    method: "POST",
    body,
    ...(type ? { headers: { "Content-Type": type } } : {}),
  });
const form = (values: Record<string, string>) => post(new URLSearchParams(values));
const introduce = (metadata: object) =>
  register(post(JSON.stringify(metadata), "application/json"));
const user = async (headers: Headers) => {
  const session = await getSession(headers);
  if (!session) throw new Error("not signed in");
  return session.user;
};
const secrets = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};
const query = (changes: Record<string, string | string[] | undefined> = {}) => ({
  ...{ client_id: clientId, redirect_uri: REDIRECT, response_type: "code", state: "a b" },
  ...{ code_challenge: secrets().challenge, code_challenge_method: "S256" },
  resource: `${appOrigin()}/mcp/${ctx.orgSlug}/crm-data-insights`,
  ...changes,
});
const read = async (changes = {}, headers = org.admin.headers) =>
  readAuthorization(query(changes), await user(headers), headers);

beforeAll(async () => {
  org = await createTestOrganization();
  ctx = org.ctx;
  const answer = await introduce({
    ...{ client_name: "Test client", redirect_uris: [REDIRECT] },
    token_endpoint_auth_method: "client_secret_post",
  });
  expect(answer.status).toBe(201);
  const client = await answer.json();
  expect(client).toMatchObject({ token_endpoint_auth_method: "none", redirect_uris: [REDIRECT] });
  expect(client).not.toHaveProperty("client_secret");
  clientId = client.client_id;
}, 60_000);

describe("what clients learn before anybody signed in", () => {
  it("leads from a server to the sign-in", async () => {
    const at = (server: string) =>
      resourceMetadata(new Request(appOrigin()), {
        params: Promise.resolve({ orgSlug: "acme", server }),
      });
    expect(await (await at("crm-data-insights")).json()).toMatchObject({
      resource: `${appOrigin()}/mcp/acme/crm-data-insights`,
      authorization_servers: [appOrigin()],
      scopes_supported: ["mcp:read"],
    });
    expect((await at("crm-nothing")).status).toBe(404);
    expect(authorizationServer()).toMatchObject({
      ...{ issuer: appOrigin(), code_challenge_methods_supported: ["S256"] },
      authorization_response_iss_parameter_supported: true,
    });
  });

  it("refuses clients without an address to return to", async () => {
    for (const redirect_uris of [[], ["http://evil.example/cb"], ["javascript:alert(1)"]])
      expect((await introduce({ client_name: "x", redirect_uris })).status).toBe(400);
    expect((await register(post("{", "application/json"))).status).toBe(400);
    expect((await register(post("x".repeat(20_000), "application/json"))).status).toBe(400);
  });
});

describe("a client without end", () => {
  it.each([
    ["register", register, () => post("{}", "application/json")],
    ["token", token, () => form({ grant_type: "x", client_id: "y" })],
    ["token", revoke, () => form({ token: "x", client_id: "y" })],
  ] as const)("is told to wait: %s", async (kind, handler, request) => {
    vi.stubEnv("TRUST_PROXY", "1");
    resetAuthThrottleForTests();
    const from = (address: string) => {
      const sent = request();
      sent.headers.set("x-forwarded-for", address);
      return sent;
    };
    for (let made = 0; made < MCP_LIMITS[kind]; made++)
      visitLimit(kind, new Headers({ "x-forwarded-for": "192.0.2.1" }));
    const refused = await handler(from("192.0.2.1"));
    const other = await handler(from("192.0.2.2"));
    vi.unstubAllEnvs();
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await refused.json()).error).toBe("temporarily_unavailable");
    expect(other.status).not.toBe(429);
    // An unknown address is nobody's: a stranger cannot use up what others need.
    for (let made = 0; made < MCP_LIMITS[kind] + 1; made++) visitLimit(kind, from("x").headers);
    expect((await handler(request())).status).not.toBe(429);
  });
});

describe("the request on the consent page", () => {
  it("never leads to an address that the client did not register", async () => {
    expect(await read({ client_id: "nobody" })).toEqual({ problem: "client" });
    expect(await read({ redirect_uri: "http://127.0.0.1:9999/other" })).toEqual({
      problem: "redirect",
    });
    expect(await read({ redirect_uri: [REDIRECT, "https://evil.example"] })).toEqual({
      problem: "redirect",
    });
  });

  it("asks for S256, a server that exists and an organization of the person", async () => {
    const other = await createTestOrganization();
    const server = (path: string) => ({ resource: `${appOrigin()}/mcp/${path}` });
    for (const [changes, problem, error] of [
      [{ code_challenge_method: "plain" }, "request", "invalid_request"],
      [{ code_challenge: undefined }, "request", "invalid_request"],
      [{ response_type: "token" }, "request", "invalid_request"],
      [{ resource: undefined }, "server", "invalid_target"],
      [server(`${ctx.orgSlug}/crm-nothing`), "server", "invalid_target"],
      [{ resource: `https://evil.example/mcp/a/crm-data-insights` }, "server", "invalid_target"],
      [server(`${other.ctx.orgSlug}/crm-data-insights`), "organization", "access_denied"],
    ] as const) {
      const answer = await read(changes);
      expect(answer).toMatchObject({ problem });
      const back = new URL(("back" in answer && answer.back?.url) || "about:blank");
      expect(back.href.startsWith(REDIRECT)).toBe(true);
      expect(Object.fromEntries(back.searchParams)).toEqual({
        ...{ error, state: "a b", iss: appOrigin() },
      });
    }
  });

  it("is refused to a member whose profile has no right to MCP", async () => {
    const member = await addAccessTestMember(ctx, {});
    expect(await read({}, member.headers)).toMatchObject({ problem: "notAllowed" });
  });

  it("gives no more than is asked for, allowed and offered", async () => {
    const answer = await read({ scope: "mcp:read mcp:execute offline_access" });
    expect(answer).toMatchObject({ scopes: ["mcp:read"], client: { name: "Test client" } });
    expect(await read({ scope: "mcp:execute" })).toMatchObject({ problem: "notAllowed" });
  });
});

describe("the way from the consent to an answer", () => {
  const agree = async (agreed: boolean) => {
    const { verifier, challenge } = secrets();
    const answer = await read({ code_challenge: challenge });
    if ("problem" in answer) throw new Error(answer.problem);
    return { verifier, url: new URL(await answerAuthorization(answer, agreed)) };
  };

  it("gives no code when the person says no", async () => {
    const { url } = await agree(false);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      ...{ error: "access_denied", state: "a b", iss: appOrigin() },
    });
  });

  it("stores a bounded number of connections for one person and keeps nobody else out", async () => {
    resetAuthThrottleForTests();
    const other = await addAccessTestMember(ctx, { profile: "administrator" });
    const errorOf = async (headers: Headers) => {
      const answer = await read({}, headers);
      if ("problem" in answer) throw new Error(answer.problem);
      return new URL(await answerAuthorization(answer, true)).searchParams.get("error");
    };
    const errors: (string | null)[] = [];
    for (let made = 0; made <= MCP_LIMITS.consent; made++)
      errors.push(await errorOf(org.admin.headers));
    expect(errors.slice(0, -1).every((error) => error === null)).toBe(true);
    expect(errors.at(-1)).toBe("temporarily_unavailable");
    expect(await errorOf(other.headers)).toBeNull();
    resetAuthThrottleForTests();
  });

  it("stores nothing for strangers whose address nobody knows, and lets others through", async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    const stored = async () => {
      const count = (table: string) =>
        `(SELECT count(*) FROM ${table} WHERE organization_id = $1) AS ${table}`;
      const text = `SELECT ${count("mcp_grants")}, ${count("mcp_tokens")}`;
      return (await pool.query(text, [ctx.orgId])).rows[0];
    };
    const before = await stored();
    for (let made = 0; made <= MCP_LIMITS.register; made++)
      expect((await introduce({ client_name: "x", redirect_uris: [REDIRECT] })).status).toBe(201);
    const unknown = `crmrefresh_${ctx.orgId.replaceAll("-", "")}_${"x".repeat(43)}`;
    for (let sent = 0; sent <= MCP_LIMITS.token; sent++)
      await token(
        form({ grant_type: "refresh_token", refresh_token: unknown, client_id: clientId }),
      );
    await revoke(form({ token: unknown, client_id: clientId }));
    expect(await stored()).toEqual(before);
    await pool.end();
    const { url, verifier } = await agree(true);
    const code = url.searchParams.get("code") ?? "";
    const common = { client_id: clientId, redirect_uri: REDIRECT, code, code_verifier: verifier };
    expect((await token(form({ grant_type: "authorization_code", ...common }))).status).toBe(200);
  });

  it("opens the server until the client gives the token back", async () => {
    const { url, verifier } = await agree(true);
    const code = url.searchParams.get("code") ?? "";
    const common = { client_id: clientId, redirect_uri: REDIRECT, code };
    const trade = (values: Record<string, string>) =>
      token(form({ grant_type: "authorization_code", ...common, ...values }));
    expect((await trade({})).status).toBe(400);
    expect((await token(form({ grant_type: "password" }))).status).toBe(400);
    expect((await token(post("{}", "application/json"))).status).toBe(400);
    expect(
      (
        await token(
          post(new URLSearchParams([...Object.entries(common), ["code", "x"]]), undefined),
        )
      ).status,
    ).toBe(400);
    const answer = await trade({ code_verifier: verifier });
    expect(answer.headers.get("Cache-Control")).toBe("no-store");
    const tokens = await answer.json();
    expect(tokens).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "mcp:read" });
    const open = async () => {
      const at = { orgSlug: ctx.orgSlug, server: "crm-data-insights" };
      const response = await answerMcp(
        new Request(`${appOrigin()}/mcp/${at.orgSlug}/${at.server}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${tokens.access_token}`,
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        }),
        at,
      );
      return response.status;
    };
    expect(await open()).toBe(200);
    const give = (client_id: string) => revoke(form({ token: tokens.refresh_token, client_id }));
    expect((await give("another")).status).toBe(200);
    expect(await open()).toBe(200);
    expect((await give(clientId)).status).toBe(200);
    expect(await open()).toBe(401);
  });
});
