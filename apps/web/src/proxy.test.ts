import { NextRequest } from "next/server";
import { expect, it } from "vitest";
import { config, proxy } from "./proxy";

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
