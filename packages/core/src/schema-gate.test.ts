import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSchemaGate } from "./schema-gate";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("createSchemaGate", () => {
  it("holds work back, looks again by itself and then costs no query", async () => {
    let left = ["0002.sql"];
    const missing = vi.fn(async () => left);
    const gate = createSchemaGate({ required: ["0001.sql", "0002.sql"], missing, log: () => {} });
    const start = vi.fn();
    await gate.whenReady(start);
    for (let request = 0; request < 100; request++)
      expect(await gate.state()).toBe("database_update_required");
    expect(missing).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();

    left = [];
    await vi.advanceTimersByTimeAsync(3_000);
    expect(start).toHaveBeenCalledTimes(1);
    for (let request = 0; request < 100; request++) expect(await gate.state()).toBe("ready");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(missing).toHaveBeenCalledTimes(2);
  });

  it("waits for a database that cannot be asked, without repeating itself in the log", async () => {
    let down = true;
    const log = vi.fn();
    const gate = createSchemaGate({
      required: ["0001.sql"],
      missing: async () => {
        if (down) throw new Error("refused");
        return [];
      },
      log,
    });
    expect(await gate.state()).toBe("database_unavailable");
    await vi.advanceTimersByTimeAsync(9_000);
    expect(log).toHaveBeenCalledTimes(1);
    down = false;
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await gate.state()).toBe("ready");
  });
});
