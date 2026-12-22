import { createFixtureRecordService } from "@crm/core/records/fixture";
import { describe, expect, it, vi } from "vitest";
import { createClientRecordService } from "./client-record-service";
import { readDefaultView, readDefaultViewId } from "./default-view";

const ctx = {
  orgId: "default-view-org",
  orgSlug: "default-view-org",
  orgName: "Org",
  userId: "user-1",
  role: "admin" as const,
};

describe("default view", () => {
  it("reads the summaries and at most one full view, not every view", async () => {
    const fixture = createFixtureRecordService(ctx);
    const client = createClientRecordService(fixture, { listUsers: async () => [] });
    const expected = (await fixture.listViews("Deals")).find((view) => view.isDefault);
    const getView = vi.spyOn(client, "getView");
    const listViews = vi.spyOn(client, "listViews");
    expect(await readDefaultViewId(client, "Deals")).toBe(expected?.id);
    expect(getView).not.toHaveBeenCalled();
    const view = await readDefaultView(client, "Deals");
    expect(view?.id).toBe(expected?.id);
    expect(view?.columns.length).toBeGreaterThan(0);
    expect(getView).toHaveBeenCalledTimes(1);
    expect(listViews).not.toHaveBeenCalled();
  });

  it("falls back to the full views on a server-side record service", async () => {
    const fixture = createFixtureRecordService(ctx);
    const expected = (await fixture.listViews("Leads")).find((view) => view.isDefault);
    expect(await readDefaultViewId(fixture, "Leads")).toBe(expected?.id);
    expect((await readDefaultView(fixture, "Leads"))?.id).toBe(expected?.id);
  });
});
