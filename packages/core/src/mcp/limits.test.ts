import { afterEach, expect, it, vi } from "vitest";
import { resetAuthThrottleForTests } from "../auth/throttle";
import { callLimit, connectionLimit, MCP_LIMITS, visitLimit } from "./limits";

afterEach(() => {
  resetAuthThrottleForTests();
  vi.unstubAllEnvs();
});
const from = (address: string) => new Headers({ "x-forwarded-for": address });
const NOW = Date.parse("2026-12-25T10:00:00Z");

it("counts each address by itself behind a trusted proxy", () => {
  vi.stubEnv("TRUST_PROXY", "1");
  for (let visit = 0; visit < MCP_LIMITS.register; visit++)
    expect(visitLimit("register", from("192.0.2.1"), NOW)).toBe(0);
  expect(visitLimit("register", from("192.0.2.1"), NOW + 20_000)).toBe(40);
  expect(visitLimit("register", from("192.0.2.2"), NOW)).toBe(0);
  expect(visitLimit("token", from("192.0.2.1"), NOW)).toBe(0);
  expect(visitLimit("register", from("192.0.2.1"), NOW + 60_000)).toBe(0);
});

it("lets nobody use up the limit of others when the address is unknown", () => {
  for (const kind of ["register", "authorize", "token"] as const)
    for (let visit = 0; visit < MCP_LIMITS[kind] * 20; visit++)
      expect(visitLimit(kind, from("192.0.2.1"), NOW)).toBe(0);
});

it("counts the refreshes of each connection by itself", () => {
  for (let refresh = 0; refresh < MCP_LIMITS.connection; refresh++)
    expect(connectionLimit("a", NOW)).toBe(0);
  expect(connectionLimit("a", NOW)).toBe(60);
  expect(connectionLimit("b", NOW)).toBe(0);
});

it("keeps a limited number of counters in a flood of addresses", () => {
  vi.stubEnv("TRUST_PROXY", "1");
  const held = () =>
    (globalThis as unknown as Record<symbol, Map<string, unknown>>)[Symbol.for("crm.throttle")]
      ?.size;
  for (let visit = 0; visit < 150_000; visit++)
    visitLimit("token", from(`2001:db8::${visit}`), NOW);
  expect(held()).toBeLessThanOrEqual(100_000);
  // The newest are still counted.
  for (let visit = 0; visit < MCP_LIMITS.token; visit++) visitLimit("token", from("new"), NOW);
  expect(visitLimit("token", from("new"), NOW)).toBe(60);
});

it("counts the calls of a person in one organization", () => {
  for (let call = 0; call < MCP_LIMITS.calls; call++)
    expect(callLimit({ orgId: "a", userId: "u" }, NOW)).toBe(0);
  expect(callLimit({ orgId: "a", userId: "u" }, NOW)).toBe(60);
  expect(callLimit({ orgId: "b", userId: "u" }, NOW)).toBe(0);
  expect(callLimit({ orgId: "a", userId: "v" }, NOW)).toBe(0);
});
