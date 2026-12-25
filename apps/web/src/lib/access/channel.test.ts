import type { OrgContext } from "@crm/core";
import { afterEach, describe, expect, it, vi } from "vitest";

const { limitedAccess } = vi.hoisted(() => ({
  limitedAccess: vi.fn(async (_ctx, snapshot, ...channels) => ({ ...snapshot, channels })),
}));
vi.mock("@crm/core/access", () => ({ getAccessSnapshot: async () => ({ userId: "u" }) }));
vi.mock("@crm/core/compliance", () => ({ limitedAccess }));

import { channelAccess, forOwnScreen, fromProgram } from "./channel";

const ctx = {} as OrgContext;
const request = (site?: string) =>
  new Request("http://localhost/x", { headers: site ? { "Sec-Fetch-Site": site } : {} });
afterEach(() => vi.unstubAllEnvs());

describe("channelAccess", () => {
  it("leaves the rights as they are on the screen", async () => {
    expect(await channelAccess(ctx)).toEqual({ userId: "u" });
    expect(limitedAccess).not.toHaveBeenCalled();
  });

  it("adds the limits of the way the records are read for", async () => {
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

  it("takes a request without the header for a program, whatever the address", () => {
    for (const address of ["http://crm.internal", "https://crm.example.test", "http://localhost"]) {
      vi.stubEnv("APP_URL", address);
      expect(fromProgram(request())).toBe(true);
    }
  });
});

describe("forOwnScreen", () => {
  const opened = (headers: Record<string, string>) =>
    forOwnScreen(new Request("http://localhost/x", { headers }));

  it("knows a page opened from the address bar, a reload and a link elsewhere", () => {
    for (const site of ["none", "same-origin", "cross-site"])
      expect(
        opened({
          "Sec-Fetch-Site": site,
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-Dest": "document",
        }),
      ).toBe(true);
  });

  it("gives nothing ahead to a program, a frame or a browser without the headers", () => {
    expect(opened({})).toBe(false);
    expect(opened({ "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors" })).toBe(false);
    expect(
      opened({
        "Sec-Fetch-Site": "cross-site",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Dest": "iframe",
      }),
    ).toBe(false);
  });
});
