import { NextRequest } from "next/server";
import { expect, it } from "vitest";
import { config, proxy } from "./proxy";

const seen = (path: string, headers: Record<string, string> = {}) =>
  proxy(new NextRequest(`http://127.0.0.1:3000${path}`, { headers })).headers.get(
    "x-middleware-request-x-crm-requested-path",
  );

it("passes the opened address on and never the caller's own value", () => {
  expect(seen("/crm/alpha/tab/Leads/42?a=1&_rsc=xyz")).toBe("/crm/alpha/tab/Leads/42?a=1");
  expect(seen("/crm/alpha", { "x-crm-requested-path": "//evil.example.test" })).toBe("/crm/alpha");
});

it("runs for pages and leaves the data routes alone", () => {
  const matcher = new RegExp(`^${config.matcher[0]}$`);
  expect(matcher.test("/crm/alpha/tab/Leads")).toBe(true);
  expect(matcher.test("/crm/v2corp/tab/Leads")).toBe(true);
  expect(matcher.test("/crm/v2.2/Leads")).toBe(false);
  expect(matcher.test("/crm/v9/users")).toBe(false);
});
