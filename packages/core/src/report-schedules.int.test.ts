import { describe, expect, it } from "vitest";
import { type Job, JobCatalog, PostgresJobQueue } from "./jobs";
import { runDueJobs } from "./jobs/testing";
import {
  createReportScheduleHandler,
  createReportScheduleStore,
  nextRunAfter,
  reportScheduleJobDefinitions,
} from "./report-schedules";
import { setOrganizationTimeZone } from "./tenancy";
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

  const setUp = async (isReportOpen?: () => Promise<boolean>) => {
    const { ctx } = await createTestOrganization();
    await setOrganizationTimeZone(ctx, { timeZone: "Europe/Istanbul" });
    const time = { now: Date.parse("2026-12-23T08:00:00.000Z") };
    const catalog = new JobCatalog(reportScheduleJobDefinitions);
    const jobQueue = new PostgresJobQueue(catalog, () => time.now);
    const deps = { jobQueue, now: () => new Date(time.now), isReportOpen };
    const store = createReportScheduleStore(deps);
    const handler = createReportScheduleHandler(deps);
    const saved = await store.save(ctx, "report-1", {
      frequency: "daily",
      time: "12:00",
      recipients: ["boss@example.com"],
      active: true,
    });
    const run = () =>
      runDueJobs({ queue: jobQueue, catalog, handlers: [handler], organizationId: ctx.orgId });
    return { ctx, time, store, handler, saved, run };
  };

  it("leaves out the runs of a report in the bin and goes on once it is back", async () => {
    let open = false;
    const { ctx, time, store, run } = await setUp(async () => open);
    time.now = Date.parse("2026-12-23T09:00:01.000Z");
    await run();
    expect(await store.get(ctx, "report-1")).toMatchObject({
      runs: [],
      nextRunAt: "2026-12-24T09:00:00.000Z",
    });
    open = true;
    time.now = Date.parse("2026-12-24T09:00:01.000Z");
    await run();
    expect((await store.get(ctx, "report-1"))?.runs).toHaveLength(1);
  });

  it("plans the next run after one that failed for good", async () => {
    const { ctx, time, store, handler, saved, run } = await setUp();
    const dueAt = saved?.nextRunAt ?? "";
    time.now = Date.parse(dueAt) + 1000;
    await handler.onFailed?.({
      organizationId: ctx.orgId,
      payload: { reportRef: "report-1", dueRef: String(Date.parse(dueAt) / 1000) },
      lastErrorCode: "internal",
    } as unknown as Job);
    expect(await store.get(ctx, "report-1")).toMatchObject({
      runs: [{ dueAt, outcome: "failed" }],
      nextRunAt: "2026-12-24T09:00:00.000Z",
    });
    time.now = Date.parse("2026-12-24T09:00:01.000Z");
    await run();
    expect((await store.get(ctx, "report-1"))?.runs).toHaveLength(2);
  });

  it("moves the planned run when the organization changes its time zone", async () => {
    const { ctx, store, saved } = await setUp();
    expect(saved?.nextRunAt).toBe("2026-12-23T09:00:00.000Z");
    await setOrganizationTimeZone(ctx, { timeZone: "Europe/Berlin" });
    await store.recover(ctx.orgId);
    expect((await store.get(ctx, "report-1"))?.nextRunAt).toBe("2026-12-23T11:00:00.000Z");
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
