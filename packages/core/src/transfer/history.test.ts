import { describe, expect, it } from "vitest";
import { createUploads, HISTORY_TTL, UPLOAD_TTL, type Upload } from "./history";

describe("TTL constants", () => {
  it("uses 30 minutes for uploads and 7 days for history", () => {
    expect(UPLOAD_TTL).toBe(1_800_000);
    expect(HISTORY_TTL).toBe(604_800_000);
  });
});

describe("createUploads", () => {
  it("starts empty for a new org", () => {
    expect(createUploads()("org", 0).size).toBe(0);
  });

  it("returns the same map for the same org and separate maps per org", () => {
    const get = createUploads();
    expect(get("a", 0)).toBe(get("a", 1));
    expect(get("a", 0)).not.toBe(get("b", 0));
  });

  it("drops an upload once its time is over", () => {
    const get = createUploads();
    get("a", 0).set("u", { id: "u", at: 0 } as Upload);
    expect(get("a", UPLOAD_TTL - 1).size).toBe(1);
    expect(get("a", UPLOAD_TTL).size).toBe(0);
  });
});
