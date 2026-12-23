import { describe, expect, it } from "vitest";
import { JobCatalog, PostgresJobQueue } from "./jobs";
import { runDueJobs } from "./jobs/testing";
import {
  createReportScheduleHandler,
  createReportScheduleStore,
  nextRunAfter,
  reportScheduleJobDefinitions,
} from "./report-schedules";
import { createTestOrganization } from "./testing";

describe("report schedules", () => {
  it("runs a due schedule on the job queue, records it as not sent and plans the next one", async () => {
    const { ctx } = await createTestOrganization();
    let clock = Date.parse("2026-12-23T08:00:00.000Z");
    const catalog = new JobCatalog(reportScheduleJobDefinitions);
    const jobQueue = new PostgresJobQueue(catalog, () => clock);
    const deps = { jobQueue, now: () => new Date(clock) };
    const store = createReportScheduleStore(deps);
    const handler = createReportScheduleHandler(deps);

    const saved = await store.save(ctx, "report-1", {
      frequency: "daily",
      time: "12:00",
      recipients: ["boss@example.com"],
      active: true,
    });
    const first = saved?.nextRunAt ?? "";
    expect(Date.parse(first)).toBeGreaterThan(clock);
    expect(saved?.runs).toEqual([]);
    expect((await store.scheduledIds(ctx)).has("report-1")).toBe(true);

    clock = Date.parse(first) + 1000;
    const { done } = await runDueJobs({
      queue: jobQueue,
      catalog,
      handlers: [handler],
      organizationId: ctx.orgId,
    });
    expect(done).toBe(1);
    const after = await store.get(ctx, "report-1");
    expect(after?.runs).toMatchObject([
      { dueAt: first, outcome: "not_sent", reason: "no_mail_account" },
    ]);
    expect(Date.parse(after?.nextRunAt ?? "") - Date.parse(first)).toBe(86_400_000);

    // A recovery pass queues the same next run again; it runs only once.
    await store.recover(ctx.orgId);
    await store.recover(ctx.orgId);
    clock = Date.parse(after?.nextRunAt ?? "") + 1000;
    await runDueJobs({ queue: jobQueue, catalog, handlers: [handler], organizationId: ctx.orgId });
    expect((await store.get(ctx, "report-1"))?.runs).toHaveLength(2);

    await store.save(ctx, "report-1", {
      frequency: "daily",
      time: "12:00",
      recipients: ["boss@example.com"],
      active: false,
    });
    clock += 3 * 86_400_000;
    expect(
      (
        await runDueJobs({
          queue: jobQueue,
          catalog,
          handlers: [handler],
          organizationId: ctx.orgId,
        })
      ).done,
    ).toBeLessThanOrEqual(1);
    expect((await store.get(ctx, "report-1"))?.runs).toHaveLength(2);
    await expect(
      store.save(ctx, "report-1", {
        frequency: "daily",
        time: "25:00",
        recipients: [],
        active: true,
      }),
    ).rejects.toThrow();
  });

  it("places weekly and monthly runs on their day in the organization's zone", () => {
    const after = new Date("2026-12-23T10:00:00.000Z"); // a Wednesday
    expect(
      nextRunAfter(
        { frequency: "weekly", time: "09:00", weekday: 1 },
        after,
        "Europe/Istanbul",
      ).toISOString(),
    ).toBe("2026-12-28T06:00:00.000Z");
    expect(
      nextRunAfter(
        { frequency: "monthly", time: "08:30", monthDay: 31 },
        new Date("2027-02-01T00:00:00Z"),
        "UTC",
      ).toISOString(),
    ).toBe("2027-02-28T08:30:00.000Z");
  });
});
