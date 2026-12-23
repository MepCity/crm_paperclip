import { describe, expect, it, vi } from "vitest";
import { createHttpRecordService } from "./http-record-service";

const view = {
  id: "all-leads",
  name: "All Leads",
  system_defined: true,
  default: true,
  fields: [{ api_name: "Full_Name" }],
  criteria: null,
  sort_by: null,
  sort_order: null,
};

describe("view reads", () => {
  it("send one request for the same view asked for several times at once", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetch = vi.fn(async () => {
      await gate;
      return { custom_views: [view] };
    });
    const service = createHttpRecordService({ orgSlug: "org", fetch });
    const reads = [1, 2, 3].map(() => service.getView("Leads", "all-leads"));
    release?.();
    const views = await Promise.all(reads);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(views.map((entry) => entry.id)).toEqual(["all-leads", "all-leads", "all-leads"]);
    // A later read asks again: only reads under way are shared.
    await service.getView("Leads", "all-leads");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("do not hand out a read that began before the view was changed", async () => {
    let stored = "Old name";
    const holds: (() => void)[] = [];
    const fetch = vi.fn(async (_path: string, options?: { method?: string }) => {
      if (options?.method && options.method !== "GET") {
        stored = "New name";
        return { custom_views: [{ ...view, name: stored }] };
      }
      const name = stored;
      await new Promise<void>((resolve) => holds.push(resolve));
      return { custom_views: [{ ...view, name }] };
    });
    const service = createHttpRecordService({ orgSlug: "org", fetch });
    const before = service.getView("Leads", "all-leads");
    await service.updateView?.("Leads", "all-leads", {
      name: "New name",
      columns: ["Full_Name"],
      sharing: { access: "only_to_me", userIds: [], roleIds: [] },
    } as never);
    const after = service.getView("Leads", "all-leads");
    for (const release of holds) release();
    expect((await before).name).toBe("Old name");
    expect((await after).name).toBe("New name");
  });
});
