import { randomUUID } from "node:crypto";
import { ForbiddenError } from "@crm/core/errors";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { describe, expect, it, vi } from "vitest";
import { parseWorkqueuePeriod, periodDays } from "./periods";
import { loadQueue, loadQueueCounts, loadQueues, loadWorkqueue, queueDefinitions } from "./queues";

describe("workqueue read model", () => {
  it("reads only the chosen queue and counts the others on their own", async () => {
    const service = createFixtureRecordService(
      {
        orgId: randomUUID(),
        orgSlug: "queue-split",
        orgName: "Queue split",
        userId: "queue-user",
        role: "member",
      },
      { listMemberIds: async () => ["queue-user"] },
    );
    await service.create("Leads", { Last_Name: "Split", Company: "Split Co" });
    const list = vi.spyOn(service, "list");
    const leads = await loadQueue(service, service.history, "leads", 1);
    expect(leads.result.records.map((record) => record.fields.Last_Name)).toContain("Split");
    expect(new Set(list.mock.calls.map(([module]) => module))).toEqual(new Set(["Leads"]));
    // A queue the reader may not open counts as null; the rest still count.
    const count = service.count.bind(service);
    vi.spyOn(service, "count").mockImplementation(async (module, query) => {
      if (module === "Campaigns") throw new ForbiddenError();
      return count(module, query);
    });
    list.mockClear();
    const counts = await loadQueueCounts(service, service.history);
    expect(counts.campaigns).toBeNull();
    // Plain queues are counted without reading their rows.
    expect(list.mock.calls.some(([module]) => module === "Deals")).toBe(false);
    expect(counts.leads).toBe(leads.count);
    // The screen shows the same numbers, and a queue that is refused is closed, not counted.
    expect(await loadWorkqueue(service, service.history, "leads", 1)).toEqual({
      opened: leads,
      counts,
    });
    const refused = await loadWorkqueue(service, service.history, "campaigns", 1);
    expect(refused).toEqual({ opened: null, counts });
    expect(counts.deals).toBe((await loadQueue(service, service.history, "deals", 1)).count);
  });

  it("reads the leads twice at most, however many came in lately", async () => {
    const ctx = {
      orgId: randomUUID(),
      orgSlug: "queue-scans",
      orgName: "Queue scans",
      userId: "queue-user",
      role: "admin" as const,
    };
    const start = new Date("2026-10-24T12:00:00.000Z");
    let now = start;
    const service = createFixtureRecordService(ctx, {
      now: () => now,
      listMemberIds: async () => ["queue-user", "other-user"],
    });
    const ids: string[] = [];
    await service.atomically(async () => {
      for (let index = 0; index < 250; index++) {
        const input = { Last_Name: `Lately ${index}`, Company: "Scan Co", Owner: "other-user" };
        ids.push((await service.create("Leads", input)).id);
      }
    });
    now = new Date("2026-10-25T12:00:00.000Z");
    await service.changeOwner("Leads", ids, "queue-user");
    const [lead = ""] = ids;
    const { events } = await service.history.list("Leads", lead, { perPage: 25 });
    const walked = vi.spyOn(Map.prototype, "values");
    /** How often the collection holding `key` was read from end to end. */
    const reads = (key: string) =>
      walked.mock.contexts.filter((map) => (map as Map<unknown, unknown>).has(key)).length;
    // All leads of the reader, and those changed lately: one read each, not one per 100 rows.
    const { counts, opened } = await loadWorkqueue(
      service,
      service.history,
      "recent-leads",
      3,
      now,
    );
    const leadReads = reads(lead);
    const eventReads = reads(events[0]?.id ?? "");
    walked.mockRestore();
    expect(leadReads).toBeGreaterThan(0);
    expect(leadReads).toBeLessThanOrEqual(2);
    expect(eventReads).toBeLessThanOrEqual(1);
    expect(counts["recent-leads"]).toBe(250);
    expect(opened?.count).toBe(250);
    expect(opened?.result.records).toHaveLength(10);
  });

  it("uses matching counts and pages and keeps Tasks owned, open and due", async () => {
    const service = createFixtureRecordService(
      {
        orgId: randomUUID(),
        orgSlug: "queue-test",
        orgName: "Queue test",
        userId: "queue-user",
        role: "admin",
      },
      { listMemberIds: async () => ["queue-user", "other-user"] },
    );
    const due = "2000-01-01";
    const included = await service.create("Tasks", {
      Subject: "Queue due task",
      Due_Date: due,
      Status: "Not Started",
    });
    const completed = await service.create("Tasks", {
      Subject: "Queue completed task",
      Due_Date: due,
      Status: "Completed",
    });
    const future = await service.create("Tasks", {
      Subject: "Queue future task",
      Due_Date: "2099-01-01",
      Status: "Not Started",
    });
    const other = await service.create("Tasks", {
      Subject: "Another owner task",
      Due_Date: due,
      Status: "Not Started",
      Owner: "other-user",
    });
    const list = vi.spyOn(service, "list");
    const count = vi.spyOn(service, "count");
    const queues = await loadQueues(service, service.history, 1);
    const tasks = queues.find((queue) => queue.id === "tasks");
    expect(tasks?.columns.map((field) => field.apiName)).toEqual([
      "Subject",
      "Due_Date",
      "Status",
      "Priority",
      "What_Id",
      "Who_Id",
    ]);
    expect(tasks?.result.records.map((record) => record.id)).toContain(included.id);
    expect(tasks?.result.records.map((record) => record.id)).not.toContain(completed.id);
    expect(tasks?.result.records.map((record) => record.id)).not.toContain(future.id);
    expect(tasks?.result.records.map((record) => record.id)).not.toContain(other.id);
    for (const queue of queues) {
      expect(queue.count).toBeGreaterThanOrEqual(queue.result.records.length);
      expect(queue.result.page).toBe(1);
      // Meetings, calls and appointments are checked to the minute and count what they read (tested below).
      if (["meetings", "calls", "appointments"].includes(queue.id)) continue;
      const definition = queueDefinitions.find((definition) => definition.id === queue.id);
      if (!definition) throw new Error("Missing queue definition");
      const listCall = list.mock.calls.find(
        ([module, query]) => module === definition.module && query?.viewId === definition.view,
      );
      expect(count).toHaveBeenCalledWith(definition.module, listCall?.[1]);
    }
  });

  it.each([
    ["Leads", "leads", "recent-leads", { Last_Name: "Synthetic", Company: "Synthetic" }],
    ["Contacts", "contacts", "recent-contacts", { Last_Name: "Synthetic" }],
  ] as const)("shows only %s that came to the user in the last three hours", async (...args) => {
    const [module, allId, recentId, input] = args;
    let now = new Date("2026-10-24T06:00:00.000Z");
    const service = createFixtureRecordService(
      {
        orgId: randomUUID(),
        orgSlug: "recent-queue-test",
        orgName: "Recent queue test",
        userId: "queue-user",
        role: "admin",
      },
      { now: () => now, listMemberIds: async () => ["queue-user", "other-user"] },
    );
    const old = await service.create(module, input);
    const edited = await service.create(module, input);
    const reassigned = await service.create(module, { ...input, Owner: "other-user" });
    now = new Date("2026-10-24T11:00:00.000Z");
    await service.update(module, edited.id, { Description: "Edited, owner unchanged" });
    await service.changeOwner(module, [reassigned.id], "queue-user");
    const fresh = await service.create(module, input);
    const others = await service.create(module, { ...input, Owner: "other-user" });
    now = new Date("2026-10-24T12:00:00.000Z");

    const queues = await loadQueues(service, service.history, 1, now);
    const read = (id: string) => queues.find((queue) => queue.id === id);
    const ids = read(recentId)?.result.records.map((record) => record.id) ?? [];
    expect([...ids].sort()).toEqual([fresh.id, reassigned.id].sort());
    expect(read(recentId)?.count).toBe(2);
    expect(ids).not.toContain(others.id);
    expect(read(allId)?.count).toBeGreaterThanOrEqual(4);
    expect(old.id).not.toBe(fresh.id);
  });

  it.each(["Events", "Calls"] as const)(
    "limits %s pages and counts to owned, open activities starting today or earlier",
    async (module) => {
      const now = new Date("2026-10-24T12:00:00.000Z");
      const service = createFixtureRecordService(
        {
          orgId: randomUUID(),
          orgSlug: "activity-queue-test",
          orgName: "Activity queue test",
          userId: "queue-user",
          role: "admin",
          timeZone: "UTC",
        },
        { now: () => now, listMemberIds: async () => ["queue-user", "other-user"] },
      );
      const create = (start: string, extra = {}) =>
        module === "Events"
          ? service.create(module, {
              Event_Title: "Queue meeting",
              Meeting_Venue__s: "In-office",
              Start_DateTime: start,
              End_DateTime: "2026-10-25T12:00:00.000Z",
              ...extra,
            })
          : service.create(module, {
              Subject: "Queue call",
              Call_Type: "Outbound",
              Call_Start_Time: start,
              Outgoing_Call_Status: "Scheduled",
              ...extra,
            });
      const included = [];
      // More than one page, including yesterday, midnight, and later today.
      for (let index = 0; index < 11; index++) {
        included.push(await create("2026-10-23T23:59:59.999Z"));
      }
      included.push(await create("2026-10-24T00:00:00.000Z"));
      included.push(await create("2026-10-24T23:59:59.999Z"));
      if (module === "Calls") {
        included.push(
          await create("2026-10-23T09:00:00.000Z", { Outgoing_Call_Status: "Overdue" }),
        );
      }
      const excluded = [
        await create("2026-10-25T00:00:00.000Z"),
        await create("2026-10-23T09:00:00.000Z", { Owner: "other-user" }),
        await create("2026-10-24T18:00:00.000Z", { Owner: "other-user" }),
      ];
      if (module === "Events") {
        for (const end of ["2026-10-24T11:59:59.999Z", now.toISOString()]) {
          excluded.push(await create("2026-10-23T09:00:00.000Z", { End_DateTime: end }));
        }
      } else {
        for (const status of ["Completed", "Cancelled"]) {
          for (const start of ["2026-10-23T09:00:00.000Z", "2026-10-24T09:00:00.000Z"]) {
            excluded.push(
              await create(start, { Outgoing_Call_Status: status, Call_Duration: "05:00" }),
            );
          }
        }
      }
      const list = vi.spyOn(service, "list");
      const count = vi.spyOn(service, "count");
      const id = module === "Events" ? "meetings" : "calls";
      const first = (await loadQueues(service, service.history, 1, now)).find(
        (queue) => queue.id === id,
      );
      if (!first) throw new Error("Missing activity queue");
      expect(first.count).toBeGreaterThanOrEqual(included.length);
      expect(first.result.records).toHaveLength(10);
      const records = [...first.result.records];
      for (let page = 2; records.length < first.count; page++) {
        const next = (await loadQueues(service, service.history, page, now)).find(
          (queue) => queue.id === id,
        );
        if (!next) throw new Error("Missing activity queue");
        expect(next.count).toBe(first.count);
        expect(next.result.records.length).toBeGreaterThan(0);
        records.push(...next.result.records);
      }
      const ids = records.map((record) => record.id);
      expect(new Set(ids).size).toBe(first.count);
      for (const record of included) expect(ids).toContain(record.id);
      for (const record of excluded) expect(ids).not.toContain(record.id);
      // Every candidate is read in pages and checked to the minute: no count query is needed.
      expect(list.mock.calls.some(([requested]) => requested === module)).toBe(true);
      expect(count.mock.calls.some(([requested]) => requested === module)).toBe(false);
    },
  );

  it("filters every activity queue by the chosen period in the reader's time zone", async () => {
    // 01:30 on 23 December in Istanbul, still 22 December in UTC.
    const now = new Date("2026-12-22T22:30:00.000Z");
    const timeZone = "Europe/Istanbul";
    const service = createFixtureRecordService(
      {
        orgId: randomUUID(),
        orgSlug: "period-queue-test",
        orgName: "Period queue test",
        userId: "queue-user",
        role: "admin",
        timeZone,
      },
      { now: () => now, listMemberIds: async () => ["queue-user"] },
    );
    const task = (Subject: string, Due_Date: string) =>
      service.create("Tasks", { Subject, Due_Date, Status: "Not Started" });
    const call = (Subject: string, Call_Start_Time: string) =>
      service.create("Calls", {
        Subject,
        Call_Type: "Outbound",
        Call_Start_Time,
        Outgoing_Call_Status: "Scheduled",
      });
    const meeting = (Event_Title: string, Start_DateTime: string, End_DateTime: string) =>
      service.create("Events", {
        Event_Title,
        Meeting_Venue__s: "In-office",
        Start_DateTime,
        End_DateTime,
      });
    await task("Late task", "2026-12-22");
    await task("Today task", "2026-12-23");
    await task("Tomorrow task", "2026-12-24");
    await task("January task", "2027-01-15");
    // 23 Dec 00:30 Istanbul = today there, although its UTC day is the 22nd.
    await call("Late call", "2026-12-22T21:00:00.000Z");
    await call("Tomorrow call", "2026-12-23T22:30:00.000Z");
    await call("January call", "2027-01-05T09:00:00.000Z");
    await meeting("Tomorrow meeting", "2026-12-24T07:00:00.000Z", "2026-12-24T08:00:00.000Z");
    await meeting("Today meeting", "2026-12-23T07:00:00.000Z", "2026-12-23T08:00:00.000Z");
    const mine = new Set([
      "Late task",
      "Today task",
      "Tomorrow task",
      "January task",
      "Late call",
      "Tomorrow call",
      "January call",
      "Tomorrow meeting",
      "Today meeting",
    ]);
    // The fixture seeds activities of its own; every page is read and only ours are compared.
    const names = async (period: Parameters<typeof periodDays>[0]) => {
      const result: Record<string, string[]> = {};
      for (const id of ["tasks", "calls", "meetings"]) {
        const titles: string[] = [];
        let total = 0;
        for (let page = 1; ; page++) {
          const queue = (
            await loadQueues(service, service.history, page, now, { period, timeZone })
          ).find((item) => item.id === id);
          if (!queue) throw new Error("Missing activity queue");
          total = queue.count;
          titles.push(
            ...queue.result.records.map((record) =>
              String(record.fields.Subject ?? record.fields.Event_Title),
            ),
          );
          if (!queue.result.moreRecords) break;
        }
        expect(titles).toHaveLength(total);
        result[id] = titles.filter((title) => mine.has(title)).sort();
      }
      return result;
    };
    expect(await names("today-overdue")).toEqual({
      tasks: ["Late task", "Today task"],
      calls: ["Late call"],
      meetings: ["Today meeting"],
    });
    expect(await names("tomorrow")).toEqual({
      tasks: ["Tomorrow task"],
      calls: ["Tomorrow call"],
      meetings: ["Tomorrow meeting"],
    });
    expect(await names("overdue")).toEqual({
      tasks: ["Late task"],
      calls: ["Late call"],
      meetings: [],
    });
    expect(await names("next-month")).toEqual({
      tasks: ["January task"],
      calls: ["January call"],
      meetings: [],
    });
    expect(await names({ date: "2026-12-24" })).toEqual({
      tasks: ["Tomorrow task"],
      calls: ["Tomorrow call"],
      meetings: ["Tomorrow meeting"],
    });
    // Reading every page of three queues takes seconds on a busy machine.
  }, 20_000);
});

describe("workqueue periods", () => {
  it("reads the address and spans whole days, weeks and months", () => {
    expect(parseWorkqueuePeriod("tomorrow")).toBe("tomorrow");
    expect(parseWorkqueuePeriod("2026-02-30")).toBe("today-overdue");
    expect(parseWorkqueuePeriod("2026-02-28")).toEqual({ date: "2026-02-28" });
    expect(parseWorkqueuePeriod(undefined)).toBe("today-overdue");
    // 31 December 2026 is a Thursday.
    expect(periodDays("this-week", "2026-12-31")).toEqual({
      from: "2026-12-28",
      before: "2027-01-04",
    });
    expect(periodDays("next-month", "2026-12-31")).toEqual({
      from: "2027-01-01",
      before: "2027-02-01",
    });
    expect(periodDays("overdue", "2026-12-31")).toEqual({ from: null, before: "2026-12-31" });
  });
});

it("lists the member's open appointments of the period", async () => {
  const at = new Date("2027-01-13T07:00:00.000Z");
  const service = createFixtureRecordService(
    {
      orgId: randomUUID(),
      orgSlug: "queue-appointments",
      orgName: "Queue appointments",
      userId: "ada",
      role: "admin",
    },
    { system: true, now: () => at, listMemberIds: async () => ["ada", "can"] },
  );
  const offered = await service.create("Services__s", {
    Service_Name: "Consulting",
    Duration: 60,
    Members: ["ada", "can"],
    Price: 5,
  });
  const contact = await service.create("Contacts", { Last_Name: "Client" });
  for (const [Appointment_Name, Appointment_Start_Time, Owner] of [
    ["Yesterday", "2027-01-12T07:00:00.000Z", "ada"],
    ["Today", "2027-01-13T11:00:00.000Z", "ada"],
    ["Of a colleague", "2027-01-13T11:00:00.000Z", "can"],
  ] as const)
    await service.create("Appointments__s", {
      Appointment_Name,
      Appointment_Start_Time,
      Owner,
      Appointment_For: { module: "Contacts", id: contact.id },
      Service_Name: { module: "Services__s", id: offered.id },
    });
  const names = async (period: "today" | "overdue") =>
    (
      await loadQueue(service, service.history, "appointments", 1, at, {
        period,
        timeZone: "Europe/Istanbul",
      })
    ).result.records.map((record) => record.fields.Appointment_Name);
  expect(await names("today")).toContain("Today");
  expect(await names("today")).not.toContain("Yesterday");
  expect(await names("today")).not.toContain("Of a colleague");
  expect(await names("overdue")).toContain("Yesterday");
  expect(await names("overdue")).not.toContain("Today");
});
