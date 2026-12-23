import type { OrgContext } from "@crm/core";
import { afterEach, describe, expect, it, vi } from "vitest";

const { limitedAccess } = vi.hoisted(() => ({
  limitedAccess: vi.fn(async (_ctx, snapshot, ...channels) => ({ ...snapshot, channels })),
}));
vi.mock("@crm/core/access", () => ({ getAccessSnapshot: async () => ({ userId: "u" }) }));
vi.mock("@crm/core/compliance", () => ({ limitedAccess }));

import { channelAccess, fromProgram, throughChannel } from "./channel";

const ctx = {} as OrgContext;
const request = (site?: string) =>
  new Request("http://localhost/x", { headers: site ? { "Sec-Fetch-Site": site } : {} });
afterEach(() => vi.unstubAllEnvs());

describe("channelAccess", () => {
  it("leaves the rights as they are on the screen", async () => {
    expect(await channelAccess(ctx)).toEqual({ userId: "u" });
    expect(limitedAccess).not.toHaveBeenCalled();
  });

  it("adds the limits of every way out in use, and only while it is in use", async () => {
    expect(await throughChannel("api", () => channelAccess(ctx, "export"))).toEqual({
      userId: "u",
      channels: ["api", "export"],
    });
    expect(await channelAccess(ctx, "functions")).toMatchObject({ channels: ["functions"] });
    expect(await channelAccess(ctx)).toEqual({ userId: "u" });
  });
});

describe("fromProgram", () => {
  it("knows a page by the header browsers send", () => {
    expect(fromProgram(request("same-origin"))).toBe(false);
    expect(fromProgram(request("cross-site"))).toBe(true);
    expect(fromProgram(request("none"))).toBe(true);
  });

  it("tells nothing apart where browsers send no header", () => {
    vi.stubEnv("APP_URL", "http://crm.internal");
    expect(fromProgram(request())).toBe(false);
    vi.stubEnv("APP_URL", "https://crm.example.test");
    expect(fromProgram(request())).toBe(true);
    vi.stubEnv("APP_URL", "http://localhost:3000");
    expect(fromProgram(request())).toBe(true);
  });
});
