import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { recordFieldChanges } from "./field-changes";
import { createFixtureRecordService } from "./index";

it("reads every change of one field with its time, and nothing of other fields", async () => {
  const ctx = {
    orgId: randomUUID(),
    orgSlug: "changes",
    orgName: "Changes",
    userId: "rep",
    role: "admin" as const,
  };
  let clock = "2026-03-01T09:00:00.000Z";
  const service = createFixtureRecordService(ctx, {
    now: () => new Date(clock),
    listMemberIds: async () => ["rep"],
  });
  const { id } = await service.create("Leads", {
    Last_Name: "A",
    Company: "C",
    Lead_Status: "Contacted",
  });
  const other = await service.create("Leads", { Last_Name: "B", Company: "C" });
  clock = "2026-03-02T09:00:00.000Z";
  await service.update("Leads", id, { Phone: "5550100" });
  clock = "2026-03-03T09:00:00.000Z";
  await service.update("Leads", id, { Lead_Status: "Junk Lead" });
  const changes = await recordFieldChanges(ctx, "Leads", "Lead_Status");
  expect(changes.get(id)).toEqual({
    complete: true,
    changes: [expect.objectContaining({ at: clock, old: "Contacted", new: "Junk Lead" })],
  });
  expect(changes.get(other.id)).toEqual({ complete: true, changes: [] });
  const outsider = { ...ctx, orgId: randomUUID() };
  expect((await recordFieldChanges(outsider, "Leads", "Lead_Status")).has(id)).toBe(false);
});
