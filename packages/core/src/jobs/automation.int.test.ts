import { schema } from "@crm/db";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { getAccessSnapshot } from "../access";
import {
  type CadenceService,
  type CadenceStep,
  type CadenceWorkerDeps,
  cadenceJobDefinitions,
  createCadenceService,
  createCadenceStepHandler,
} from "../cadences";
import {
  createJourneyActionHandler,
  createJourneysService,
  type JourneysService,
  type JourneysWorkerDeps,
  journeyJobDefinitions,
} from "../journeys";
import type { RecordService } from "../records";
import { createFixtureRecordService } from "../records/fixture";
import { combineWriteObservers } from "../records/write-observer";
import {
  listMemberIds,
  type OrgContext,
  setOrganizationTimeZone,
  systemOrgContext,
  withOrg,
} from "../tenancy";
import { createTestOrganization } from "../testing";
import { JobCatalog, PostgresJobQueue } from "./index";
import { runDueJobs } from "./testing";

const catalog = new JobCatalog([...cadenceJobDefinitions, ...journeyJobDefinitions]);
const MINUTE = 60_000;
const minutes = (amount: number) => ({ amount, unit: "minutes" as const });
const task = (id: string, amount: number): CadenceStep => ({
  id,
  kind: "task",
  delay: minutes(amount),
  subject: `Task ${id}`,
  dueOffsetDays: 0,
  priority: "Normal",
});

describe("time-based work through the durable queue", () => {
  let ctx: OrgContext;
  let now: Date;
  let queue: PostgresJobQueue;
  let cadenceDeps: CadenceWorkerDeps;
  let journeyDeps: JourneysWorkerDeps;
  let cadences: CadenceService;
  let journeys: JourneysService;
  let records: RecordService;
  /** Lets a test break the record service of the worker. */
  let wrap: (service: RecordService) => RecordService;

  const later = (amount: number) => {
    now = new Date(now.getTime() + amount * MINUTE);
  };
  // Handlers and queue are made anew for every pass, as after a restart: only the database counts.
  const run = () =>
    runDueJobs({
      queue: new PostgresJobQueue(
        catalog,
        () => now.getTime(),
        () => 1,
      ),
      catalog,
      handlers: [createCadenceStepHandler(cadenceDeps), createJourneyActionHandler(journeyDeps)],
      organizationId: ctx.orgId,
    });
  const activities = async (module: "Tasks" | "Calls", subject: string) => {
    const viewId = module === "Tasks" ? "all-tasks" : "all-calls";
    const found = [];
    for (let page = 1; ; page++) {
      const listed = await records.list(module, { viewId, page, perPage: 100 });
      found.push(...listed.records.filter((record) => record.fields.Subject === subject));
      if (!listed.moreRecords) return found;
    }
  };
  const lead = () =>
    records.create("Leads", { Last_Name: "Yılmaz", Company: "Test", Email: "y@example.test" });
  const enroll = async (steps: CadenceStep[]) => {
    const record = await lead();
    const cadence = await cadences.createCadence(ctx, { name: "Follow up", module: "Leads" });
    await cadences.updateCadenceDraft(ctx, cadence.id, { steps });
    await cadences.publishCadence(ctx, cadence.id);
    await cadences.activateCadence(ctx, cadence.id);
    await cadences.enrollRecord(
      ctx,
      { cadenceId: cadence.id, recordModule: "Leads", recordId: record.id },
      { accessSnapshot: await getAccessSnapshot(ctx), recordService: records },
    );
    return { leadId: record.id, cadenceId: cadence.id };
  };
  const enrollment = async (leadId: string) => {
    const [item] = await cadences.listRecordEnrollments(ctx, "Leads", leadId);
    if (!item) throw new Error("expected an enrollment");
    return item;
  };

  beforeEach(async () => {
    ({ ctx } = await createTestOrganization());
    now = new Date("2026-12-21T21:30:00.000Z"); // 00:30 on the 22nd in Istanbul
    wrap = (service) => service;
    queue = new PostgresJobQueue(catalog, () => now.getTime());
    const system = (organization: OrgContext) =>
      wrap(
        createFixtureRecordService(organization, {
          system: true,
          now: () => now,
          listMemberIds: () => listMemberIds(organization.orgId),
        }),
      );
    const shared = {
      jobQueue: queue,
      now: () => now,
      accessSnapshotProvider: (organization: OrgContext, userId: string) =>
        getAccessSnapshot({ ...organization, userId, accessVersion: undefined }),
      recordServiceFor: system,
    };
    cadenceDeps = shared;
    journeyDeps = shared;
    cadences = createCadenceService({ jobQueue: queue, now: () => now });
    journeys = createJourneysService(journeyDeps);
    records = createFixtureRecordService(ctx, {
      system: true,
      now: () => now,
      listMemberIds: () => listMemberIds(ctx.orgId),
      writeObserver: combineWriteObservers(
        cadences.writeObserver(ctx),
        journeys.writeObserver(ctx),
      ),
    });
  });

  it("runs every step at its time and never calls an unsent email sent", async () => {
    const { leadId, cadenceId } = await enroll([
      task("one", 10),
      { id: "two", kind: "email", delay: minutes(5), name: "Hello" },
      { id: "three", kind: "call", delay: minutes(5), subject: "Ring", callType: "Outbound" },
    ]);
    later(9);
    await run();
    expect(await activities("Tasks", "Task one")).toEqual([]);
    later(1);
    await run();
    await run();
    const [made] = await activities("Tasks", "Task one");
    expect(await activities("Tasks", "Task one")).toHaveLength(1);
    expect(made?.fields).toMatchObject({
      Due_Date: "2026-12-22",
      Who_Id: { module: "Leads", id: leadId },
    });
    later(5);
    await run();
    later(5);
    await run();
    expect(await activities("Calls", "Ring")).toHaveLength(1);
    const finished = await enrollment(leadId);
    expect(finished.status).toBe("completed");
    expect(finished.steps.map((step) => [step.run?.outcome, step.run?.outcomeReason])).toEqual([
      ["completed", null],
      ["skipped", "no_mail_account"],
      ["completed", null],
    ]);
    const options = { recordService: records };
    // The call is still to be made: due since now, not logged as done.
    expect((await activities("Calls", "Ring"))[0]?.fields.Outgoing_Call_Status).toMatch(
      /Scheduled|Overdue/,
    );
    const report = await cadences.getCadenceReport(ctx, cadenceId, options);
    expect(report.stepMetrics[2]).toMatchObject({ callsCreated: 1, callsCompleted: 0 });
    const count = async () =>
      (await cadences.getCadenceReport(ctx, cadenceId, options)).stepMetrics.map((step) => [
        step.tasksCreated,
        step.tasksCompleted,
        step.emailsSent,
      ]);
    expect((await count())[0]?.slice(0, 2)).toEqual([1, 0]);
    expect((await count())[1]?.[2]).toBe(0);
    await records.update("Tasks", made?.id ?? "", { Status: "Completed" });
    expect((await count())[0]?.slice(0, 2)).toEqual([1, 1]);
  });

  it("also stores an inbound call step", async () => {
    await enroll([
      { id: "in", kind: "call", delay: minutes(0), subject: "Inbound", callType: "Inbound" },
    ]);
    expect((await run()).failures).toEqual([]);
    expect(await activities("Calls", "Inbound")).toHaveLength(1);
  });

  it("uses the organization's own zone for the due day", async () => {
    await setOrganizationTimeZone(ctx, { timeZone: "America/New_York" });
    await enroll([task("ny", 0)]);
    await run();
    expect((await activities("Tasks", "Task ny"))[0]?.fields.Due_Date).toBe("2026-12-21");
  });

  it.each([
    ["conversion", "lead_converted"],
    ["deletion", "record_deleted"],
  ])("stops on lead %s", async (how, reason) => {
    const { leadId } = await enroll([task("never", 10)]);
    if (how === "conversion")
      await records.convertLead(leadId, { contact: { create: { Last_Name: "Yılmaz" } } });
    else await records.delete("Leads", [leadId]);
    expect(await enrollment(leadId)).toMatchObject({ status: "exited", reason });
    later(20);
    await run();
    expect(await activities("Tasks", "Task never")).toEqual([]);
  });

  it("a pause holds the step and a resume continues it once", async () => {
    const { leadId } = await enroll([task("paused", 10)]);
    const { id } = await enrollment(leadId);
    await cadences.pauseEnrollment(ctx, id);
    later(20);
    await run();
    expect(await activities("Tasks", "Task paused")).toEqual([]);
    await cadences.resumeEnrollment(ctx, id);
    later(20);
    await run();
    expect(await activities("Tasks", "Task paused")).toHaveLength(1);
  });

  it("a step that dies after its task was stored makes no second task", async () => {
    const { leadId } = await enroll([task("crash", 0)]);
    let crash = true;
    wrap = (service) =>
      new Proxy(service, {
        get(target, name, receiver) {
          if (name !== "create") return Reflect.get(target, name, receiver);
          return async (...input: Parameters<RecordService["create"]>) => {
            const record = await target.create(...input);
            if (crash) throw new Error("the process died here");
            return record;
          };
        },
      });
    expect((await run()).failures).toHaveLength(1);
    crash = false;
    later(1);
    await run();
    expect(await activities("Tasks", "Task crash")).toHaveLength(1);
    expect((await enrollment(leadId)).status).toBe("completed");
  });

  it("a step that keeps failing ends as a visible failure", async () => {
    const { leadId } = await enroll([task("broken", 0), task("after", 0)]);
    wrap = (service) =>
      new Proxy(service, {
        get(target, name, receiver) {
          if (name !== "create") return Reflect.get(target, name, receiver);
          return async () => {
            throw new Error("storage unavailable");
          };
        },
      });
    let failures = 0;
    for (let attempt = 0; attempt < 8; attempt++) {
      failures += (await run()).failures.length;
      later(20);
    }
    expect(failures).toBe(5);
    const handler = createCadenceStepHandler(cadenceDeps);
    for (const job of await queue.unsettledFailures(100)) {
      if (job.organizationId === ctx.orgId) await handler.onFailed(job);
    }
    const stopped = await enrollment(leadId);
    expect(stopped).toMatchObject({ status: "stopped", reason: "step_failed" });
    expect(stopped.steps[0]?.run?.outcome).toBe("failed");
  });

  it("runs delayed journey actions and deadlines at their time, once", async () => {
    const journey = await journeys.createJourney(ctx, { name: "Onboard", module: "Leads" });
    await journeys.updateJourneyDraft(ctx, journey.id, {
      states: [
        {
          id: "start",
          name: "Start",
          isStart: true,
          actions: [
            { id: "wait", kind: "task", timing: minutes(30), subject: "Delayed", dueOffsetDays: 1 },
          ],
          deadline: minutes(60),
        },
        {
          id: "late",
          name: "Late",
          isStart: false,
          actions: [{ id: "chase", kind: "task", timing: "immediate", subject: "Chase" }],
        },
      ],
      transitions: [{ id: "missed", from: "start", to: "late", trigger: "deadline_missed" }],
    });
    await journeys.publishJourney(ctx, journey.id);
    await journeys.activateJourney(ctx, journey.id);
    await lead();
    later(29);
    await run();
    expect(await activities("Tasks", "Delayed")).toEqual([]);
    later(1);
    await run();
    await run();
    const delayed = await activities("Tasks", "Delayed");
    expect(delayed.map((record) => record.fields.Due_Date)).toEqual(["2026-12-23"]);
    expect(await activities("Tasks", "Chase")).toEqual([]);
    later(30);
    await run();
    await run();
    expect(await activities("Tasks", "Chase")).toHaveLength(1);
    const instances = await withOrg(systemOrgContext(ctx.orgId), (tx) =>
      tx
        .select()
        .from(schema.journeyInstances)
        .where(eq(schema.journeyInstances.organizationId, ctx.orgId)),
    );
    expect(instances.map((item) => item.currentStateId)).toEqual(["late"]);
  });
});
