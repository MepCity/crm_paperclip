import { afterEach, describe, expect, it, vi } from "vitest";
import { createPortalRecord } from "./portal-client";

describe("portal client errors", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("names the field that was refused", async () => {
    vi.stubGlobal("fetch", async () =>
      Response.json(
        {
          message: "Check the highlighted fields.",
          errors: { Case_Origin: ["This field cannot be edited."] },
        },
        { status: 422 },
      ),
    );
    await expect(createPortalRecord("acme", "Cases", {}, "en")).rejects.toThrow(
      "Case Origin: This field cannot be edited.",
    );
  });
});
