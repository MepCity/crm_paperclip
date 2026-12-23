import { describe, expect, it } from "vitest";
import config from "./next.config";

describe("next config", () => {
  it("keeps upgrade reminders off so next dev leaves the tracked AGENTS.md alone", () => {
    expect(config.experimental?.agentUpgrade).toBe(false);
  });

  it("keeps the arguments of actions out of the log, because keys and tokens are among them", () => {
    expect(config.logging).toMatchObject({ serverFunctions: false });
  });
});
