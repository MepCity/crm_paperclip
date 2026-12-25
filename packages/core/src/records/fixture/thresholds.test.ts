import { describe, expect, it } from "vitest";
import { ConflictError, ForbiddenError, ValidationError } from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import type { RecordInput, RecordWriteOptions } from "../contract";
import { periodStart, type ThresholdCalendar } from "../thresholds";
import { createFixtureRecordService } from "./index";
import { ThresholdService } from "./threshold-service";

const MEMBERS = ["admin", "ann", "bob", "carl", "dora"];
const calendar: ThresholdCalendar = { timeZone: "Europe/Istanbul", weekStartsOn: 1 };
let next = 0;

function setup(start = "2026-03-10T08:00:00Z") {
  const ctx: OrgContext = {
    orgId: `threshold-org-${++next}`,
    orgSlug: "thresholds",
    orgName: "Thresholds",
    userId: "admin",
    role: "admin",
  };
  const clock = { now: new Date(start), members: [...MEMBERS] };
  const options = { now: () => clock.now, listMemberIds: async () => clock.members };
  const records = createFixtureRecordService(ctx, { system: true, ...options });
  const thresholds = new ThresholdService(ctx, { ...options, calendar: async () => calendar });
  /** A record an assignment rule gives to `owner`. */
  const give = async (
    owner: string,
    fields: RecordInput = {},
    more: Partial<NonNullable<RecordWriteOptions["assignment"]>> = {},
  ) =>
    records.create(
      "Leads",
      { Last_Name: "Kaya", Company: "C", ...fields, Owner: owner },
      { assignment: { ruleId: "rule", channel: "rule", calendar, ...more } },
    );
  return { ctx, clock, options, records, thresholds, give };
}
const threshold = (fields: Record<string, unknown> = {}) => ({
  module: "Leads",
  active: true,
  period: "day",
  users: [
    { userId: "ann", max: 2 },
    { userId: "bob", max: 1 },
  ],
  backlog: null,
  defaultAssigneeId: "dora",
  exemption: null,
  applyTo: { workflow: true, api: true },
  redistribution: null,
  ...fields,
});
const when = (field: string, comparator: string, value: unknown) => ({
  rows: [{ field, comparator, value }],
  pattern: "1",
});

describe("the period of a threshold", () => {
  const start = (now: string, period: "day" | "week" | "month", own = calendar) =>
    new Date(periodStart(Date.parse(now), period, own)).toISOString();

  it("follows the organization's time zone and first day of the week", () => {
    // 22:30 UTC on Sunday is already Monday in Istanbul.
    const now = "2026-03-01T22:30:00Z";
    expect(start(now, "day")).toBe("2026-03-01T21:00:00.000Z");
    expect(start(now, "week")).toBe("2026-03-01T21:00:00.000Z");
    expect(start(now, "week", { ...calendar, weekStartsOn: 0 })).toBe("2026-02-28T21:00:00.000Z");
    expect(start(now, "month")).toBe("2026-02-28T21:00:00.000Z");
    expect(start(now, "month", { timeZone: "America/New_York", weekStartsOn: 0 })).toBe(
      "2026-03-01T05:00:00.000Z",
    );
  });

  it("is right across a clock change", () => {
    const berlin = { timeZone: "Europe/Berlin", weekStartsOn: 1 };
    expect(start("2026-03-30T10:00:00Z", "week", berlin)).toBe("2026-03-29T22:00:00.000Z");
    expect(start("2026-03-29T10:00:00Z", "week", berlin)).toBe("2026-03-22T23:00:00.000Z");
  });
});

describe("assignment thresholds", () => {
  it("sends what is over the limit to the default assignee until the next period", async () => {
    const { clock, thresholds, give } = setup();
    await thresholds.save(threshold());
    const owners = [];
    for (let index = 0; index < 4; index++) owners.push((await give("ann")).fields.Owner);
    expect(owners).toEqual(["ann", "ann", "dora", "dora"]);
    expect((await give("carl")).fields.Owner).toBe("carl");
    clock.now = new Date("2026-03-10T20:59:00Z");
    expect((await give("ann")).fields.Owner).toBe("dora");
    clock.now = new Date("2026-03-10T21:00:00Z");
    const fresh = await give("ann");
    expect(fresh.fields.Owner).toBe("ann");
    expect(Object.keys(fresh.fields).some((name) => name.startsWith("$"))).toBe(false);
  });

  it("is exact when many records arrive at once", async () => {
    const { thresholds, give, records } = setup();
    await thresholds.save(threshold({ users: [{ userId: "ann", max: 7 }] }));
    const given = await Promise.all(Array.from({ length: 40 }, () => give("ann")));
    expect(given.filter((record) => record.fields.Owner === "ann")).toHaveLength(7);
    expect(given.filter((record) => record.fields.Owner === "dora")).toHaveLength(33);
    expect(await records.assignmentPermit("Leads", "ann", calendar)).toMatchObject({
      allow: false,
      reason: "limit_reached",
      remaining: 0,
      assigned: 7,
    });
  });

  it("counts what people give by hand but never holds it back", async () => {
    const { thresholds, give, records } = setup();
    await thresholds.save(threshold());
    const { id } = await records.create("Leads", { Last_Name: "A", Company: "C", Owner: "ann" });
    await records.changeOwner("Leads", [id], "bob");
    expect(await records.assignmentPermit("Leads", "ann", calendar)).toMatchObject({
      remaining: 1,
    });
    expect((await give("bob")).fields.Owner).toBe("dora");
    const byHand = await records.create("Leads", { Last_Name: "B", Company: "C", Owner: "bob" });
    expect(byHand.fields.Owner).toBe("bob");
    expect((await records.update("Leads", byHand.id, { City: "Van" })).fields.Owner).toBe("bob");
    expect((await thresholds.stats((await thresholds.list())[0]?.id ?? "")).users).toMatchObject([
      { userId: "ann", assigned: 1, max: 2 },
      { userId: "bob", assigned: 2, max: 1, allow: false },
    ]);
  });

  it("reads the days of its exemption in the organization's zone, whoever gives", async () => {
    // Still 10 March in Istanbul, already the 11th in Tokyo.
    const { ctx, options, thresholds, records } = setup("2026-03-10T20:00:00Z");
    await thresholds.save(threshold({ exemption: when("Created_Time", "equal", "2026-03-10") }));
    const far = { ...ctx, timeZone: "Asia/Tokyo", orgTimeZone: calendar.timeZone };
    await createFixtureRecordService(far, { system: true, ...options }).create("Leads", {
      ...{ Last_Name: "A", Company: "C", Owner: "ann" },
    });
    expect(await records.assignmentPermit("Leads", "ann", calendar)).toMatchObject({
      assigned: 0,
    });
  });

  it("counts what people already got when the threshold is made", async () => {
    const { clock, thresholds, give, records } = setup("2026-03-09T08:00:00Z");
    await records.create("Leads", { Last_Name: "Old", Company: "C", Owner: "ann" });
    clock.now = new Date("2026-03-10T08:00:00Z");
    await records.create("Leads", { Last_Name: "New", Company: "C", Owner: "ann" });
    await thresholds.save(threshold());
    expect((await give("ann")).fields.Owner).toBe("ann");
    expect((await give("ann")).fields.Owner).toBe("dora");
  });

  it("stops at the allowed backlog", async () => {
    const { clock, thresholds, give, records } = setup("2026-03-01T08:00:00Z");
    const old = await records.create("Leads", { Last_Name: "Old", Company: "C", Owner: "ann" });
    clock.now = new Date("2026-03-10T08:00:00Z");
    await thresholds.save(
      threshold({
        backlog: {
          criteria: when("Lead_Status", "not_equal", "Contacted"),
          ageDays: 5,
          max: 1,
        },
      }),
    );
    expect(await records.assignmentPermit("Leads", "ann", calendar)).toMatchObject({
      reason: "backlog",
      backlog: 1,
    });
    expect((await give("ann")).fields.Owner).toBe("dora");
    await records.update("Leads", old.id, { Lead_Status: "Contacted" });
    expect((await give("ann")).fields.Owner).toBe("ann");
  });

  it("leaves exempt records and switched-off uses alone", async () => {
    const { thresholds, give } = setup();
    const saved = await thresholds.save(
      threshold({
        exemption: when("City", "equal", "Van"),
        applyTo: { workflow: false, api: true },
      }),
    );
    for (let index = 0; index < 3; index++)
      expect((await give("bob", { City: "Van" })).fields.Owner).toBe("bob");
    expect((await give("bob")).fields.Owner).toBe("bob");
    expect((await give("bob")).fields.Owner).toBe("dora");
    expect((await give("bob", {}, { channel: "api" })).fields.Owner).toBe("dora");
    expect((await give("bob", {}, { channel: "workflow" })).fields.Owner).toBe("bob");
    await thresholds.setActive(saved.id, false);
    expect((await give("bob")).fields.Owner).toBe("bob");
  });

  it("never gives a record to somebody who left", async () => {
    const { clock, thresholds, give } = setup();
    await thresholds.save(threshold({ users: [{ userId: "bob", max: 1 }] }));
    await give("bob");
    clock.members = clock.members.filter((id) => id !== "dora");
    expect((await give("bob", {}, { fallbackOwnerId: "carl" })).fields.Owner).toBe("carl");
    expect((await give("bob", {}, { fallbackOwnerId: "gone" })).fields.Owner).toBe("admin");
    clock.members = clock.members.filter((id) => id !== "bob");
    await expect(give("bob")).rejects.toThrow(ValidationError);
  });

  it("does not count a merge or a restore, and refuses a strict assignment over the limit", async () => {
    const { thresholds, give, records } = setup();
    await thresholds.save(threshold({ users: [{ userId: "ann", max: 3 }] }));
    const first = await give("ann");
    const second = await give("ann");
    await records.delete("Leads", [second.id]);
    const [binned] = (await records.recycleBin.list()).entries;
    await records.recycleBin.restore([String(binned?.id)]);
    await records.merge("Leads", { masterId: first.id, duplicateIds: [second.id], values: {} });
    expect(await records.assignmentPermit("Leads", "ann", calendar)).toMatchObject({ assigned: 2 });
    await give("ann");
    await expect(give("ann", {}, { strict: true })).rejects.toThrow(ConflictError);
  });

  it("lists the records that wait in the chosen order until somebody else owns them", async () => {
    const { clock, thresholds, give, records } = setup();
    const redistribution = {
      every: { amount: 30, unit: "minutes" },
      to: "user",
      longest: { amount: 2, unit: "days" },
      after: { kind: "users", userIds: ["carl"] },
      orderBy: null,
    };
    const saved = await thresholds.save(
      threshold({ users: [{ userId: "bob", max: 1 }], redistribution }),
    );
    await give("bob");
    const zeynep = await give("bob", { Last_Name: "Zeynep" });
    clock.now = new Date(clock.now.getTime() + 60_000);
    const ali = await give("bob", { Last_Name: "Ali" });
    const waiting = async () =>
      (await thresholds.waiting()).flatMap(({ records: rows }) =>
        rows.map(({ record }) => record.id),
      );
    expect(await waiting()).toEqual([zeynep.id, ali.id]);
    await thresholds.save(
      threshold({
        users: [{ userId: "bob", max: 1 }],
        redistribution: { ...redistribution, orderBy: { field: "Last_Name", order: "asc" } },
      }),
      { id: saved.id, revision: 1 },
    );
    expect(await waiting()).toEqual([ali.id, zeynep.id]);
    await records.changeOwner("Leads", [ali.id], "ann");
    await records.changeOwner("Leads", [ali.id], "dora");
    expect(await waiting()).toEqual([zeynep.id]);
    expect((await thresholds.stats(saved.id)).waiting).toBe(1);
  });

  it("refuses a threshold that contradicts itself or another one", async () => {
    const { thresholds } = setup();
    const refused = (input: unknown, field: string) =>
      expect(thresholds.save(input)).rejects.toMatchObject({
        fieldErrors: { [field]: [expect.any(String)] },
      });
    await refused(threshold({ users: [] }), "users");
    await refused(threshold({ users: [{ userId: "ann", max: 0 }] }), "users.0.max");
    await refused(threshold({ users: [{ userId: "gone", max: 1 }] }), "users");
    await refused(threshold({ defaultAssigneeId: "ann" }), "defaultAssigneeId");
    await refused(threshold({ defaultAssigneeId: "gone" }), "defaultAssigneeId");
    await refused(
      threshold({ backlog: { criteria: null, ageDays: 61, max: 1 } }),
      "backlog.ageDays",
    );
    await refused(threshold({ exemption: when("Nothing", "equal", "x") }), "exemption");
    const saved = await thresholds.save(threshold());
    await refused(
      threshold({ users: [{ userId: "bob", max: 5 }], defaultAssigneeId: "carl" }),
      "users",
    );
    await refused(threshold({ users: [{ userId: "dora", max: 5 }] }), "users");
    await refused(
      threshold({ users: [{ userId: "carl", max: 5 }], defaultAssigneeId: "ann" }),
      "defaultAssigneeId",
    );
    await thresholds.save(threshold({ module: "Deals" }));
    await expect(thresholds.save(threshold(), { id: saved.id, revision: 7 })).rejects.toThrow(
      ConflictError,
    );
  });

  it("belongs to administrators and to one organization", async () => {
    const { ctx, options, thresholds } = setup();
    const saved = await thresholds.save(threshold());
    const member = new ThresholdService(
      { ...ctx, role: "member" },
      { ...options, calendar: async () => calendar },
    );
    for (const attempt of [
      () => member.list(),
      () => member.get(saved.id),
      () => member.save(threshold({ module: "Cases" })),
      () => member.setActive(saved.id, false),
      () => member.stats(saved.id),
      () => member.remove(saved.id),
    ])
      await expect(attempt()).rejects.toThrow(ForbiddenError);
    const elsewhere = setup();
    expect(await elsewhere.thresholds.list()).toEqual([]);
    for (let index = 0; index < 3; index++)
      expect((await elsewhere.give("bob")).fields.Owner).toBe("bob");
  });
});
