import { afterEach, expect, it, vi } from "vitest";
import { resetAuthThrottleForTests } from "../auth/throttle";
import { callLimit, MCP_LIMITS, visitLimit } from "./limits";

afterEach(() => {
  resetAuthThrottleForTests();
  vi.unstubAllEnvs();
});
const from = (address: string) => new Headers({ "x-forwarded-for": address });
const NOW = Date.parse("2026-12-25T10:00:00Z");

it("counts each address by itself behind a trusted proxy", () => {
  vi.stubEnv("TRUST_PROXY", "1");
  for (let visit = 0; visit < MCP_LIMITS.register.address; visit++)
    expect(visitLimit("register", from("192.0.2.1"), NOW)).toBe(0);
  expect(visitLimit("register", from("192.0.2.1"), NOW + 20_000)).toBe(40);
  expect(visitLimit("register", from("192.0.2.2"), NOW)).toBe(0);
  expect(visitLimit("token", from("192.0.2.1"), NOW)).toBe(0);
  expect(visitLimit("register", from("192.0.2.1"), NOW + 60_000)).toBe(0);
});

it("does not believe an address without one, and allows everybody together more", () => {
  for (let visit = 0; visit < MCP_LIMITS.register.everybody; visit++)
    expect(visitLimit("register", from(`192.0.2.${visit % 200}`), NOW)).toBe(0);
  expect(visitLimit("register", from("198.51.100.1"), NOW)).toBe(60);
});

it("counts the calls of a person in one organization", () => {
  for (let call = 0; call < MCP_LIMITS.calls; call++)
    expect(callLimit({ orgId: "a", userId: "u" }, NOW)).toBe(0);
  expect(callLimit({ orgId: "a", userId: "u" }, NOW)).toBe(60);
  expect(callLimit({ orgId: "b", userId: "u" }, NOW)).toBe(0);
  expect(callLimit({ orgId: "a", userId: "v" }, NOW)).toBe(0);
});
