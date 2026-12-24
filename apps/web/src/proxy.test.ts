import { MCP_LIMITS } from "@crm/core/mcp/limits";
import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { config, proxy } from "./proxy";

afterEach(() => vi.unstubAllEnvs());

const seen = async (path: string, headers: Record<string, string> = {}) =>
  (await proxy(new NextRequest(`http://127.0.0.1:3000${path}`, { headers }))).headers.get(
    "x-middleware-request-x-crm-requested-path",
  );

it("passes the opened address on and never the caller's own value", async () => {
  expect(await seen("/crm/alpha/tab/Leads/42?a=1&_rsc=xyz")).toBe("/crm/alpha/tab/Leads/42?a=1");
  expect(await seen("/crm/alpha", { "x-crm-requested-path": "//evil.example.test" })).toBe(
    "/crm/alpha",
  );
});

it("runs for pages and leaves the data routes and the health address alone", () => {
  const matcher = new RegExp(`^${config.matcher[0]}$`);
  expect(matcher.test("/crm/alpha/tab/Leads")).toBe(true);
  expect(matcher.test("/crm/v2corp/tab/Leads")).toBe(true);
  expect(matcher.test("/crm/v2.2/Leads")).toBe(false);
  expect(matcher.test("/crm/v9/users")).toBe(false);
  for (const path of ["/", "/portal/a", "/api/auth/sign-in/email", "/api/public/webforms/k"])
    expect(matcher.test(path), path).toBe(true);
  expect(matcher.test("/api/health")).toBe(false);
  expect(matcher.test("/mcp/alpha/crm-data-insights")).toBe(false);
  expect(matcher.test("/_next/static/a.js")).toBe(false);
});

it("answers a consent page that one address asks for too often with 429", async () => {
  vi.stubEnv("TRUST_PROXY", "1");
  const ask = (path: string, address = "192.0.2.1") =>
    proxy(
      new NextRequest(`http://127.0.0.1:3000${path}`, { headers: { "x-forwarded-for": address } }),
    );
  for (let visit = 0; visit < MCP_LIMITS.authorize; visit++)
    expect((await ask("/oauth/authorize?client_id=x")).status).toBe(200);
  const refused = await ask("/oauth/authorize?client_id=x");
  expect(refused.status).toBe(429);
  expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(0);
  expect(await refused.text()).toContain("Çok fazla istek");
  expect((await ask("/sign-in")).status).toBe(200);
  expect((await ask("/oauth/authorize?client_id=x", "192.0.2.2")).status).toBe(200);
});
