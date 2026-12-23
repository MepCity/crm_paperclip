import { describe, expect, it, vi } from "vitest";
import { createFixtureRecordService } from "../records/fixture";
import { ThresholdService } from "../records/fixture/threshold-service";
import type { OrgContext } from "../tenancy/types";
import { type RedistributionDeps, redistribute } from "./redistribution";
import { DEFAULT_WORK_DAYS, spanEnd } from "./time";

const calendar = { timeZone: "Europe/Istanbul", weekStartsOn: 1 };
const MINUTE = 60_000;
let next = 0;

/** Bob may get one lead a day; the second and third wait with Dora. */
async function setup(redistribution: Record<string, unknown> = {}) {
  const ctx: OrgContext = {
    orgId: `redistribution-org-${++next}`,
    orgSlug: "redistribution",
    orgName: "Redistribution",
    userId: "admin",
    role: "admin",
  };
  const clock = {
    now: new Date("2026-03-10T08:00:00Z"),
    members: ["admin", "ann", "bob", "carl", "dora"],
  };
  const options = { now: () => clock.now, listMemberIds: async () => clock.members };
  const records = createFixtureRecordService(ctx, { system: true, ...options });
  const thresholds = new ThresholdService(ctx, { ...options, calendar: async () => calendar });
  const saved = await thresholds.save({
    module: "Leads",
    active: true,
    period: "day",
    users: [
      { userId: "bob", max: 1 },
      { userId: "ann", max: 1 },
    ],
    backlog: null,
    defaultAssigneeId: "dora",
    exemption: null,
    applyTo: { workflow: true, api: true },
    redistribution: {
      every: { amount: 30, unit: "minutes" },
      to: "user",
      longest: { amount: 2, unit: "days" },
      after: { kind: "users", userIds: ["carl", "ann"] },
      orderBy: null,
      ...redistribution,
    },
  });
  const ids: string[] = [];
  for (const name of ["First", "Second", "Third"])
    ids.push(
      (
        await records.create(
          "Leads",
          { Last_Name: name, Company: "C", Owner: "bob" },
          { assignment: { ruleId: "rule", channel: "rule", calendar } },
        )
      ).id,
    );
  const owners = () =>
    Promise.all(ids.map(async (id) => (await records.get("Leads", id)).fields.Owner));
  const deps = (more: Partial<RedistributionDeps> = {}): RedistributionDeps => ({
    thresholds,
    records,
    calendar,
    workDays: DEFAULT_WORK_DAYS,
    members: clock.members,
    pick: async () => null,
    now: () => clock.now,
    ...more,
  });
  const wait = (minutes: number) => {
    clock.now = new Date(clock.now.getTime() + minutes * MINUTE);
  };
  return { clock, records, thresholds, saved, ids, owners, deps, wait };
}
/** An assignment rule that names these people in turn. */
const turns = (...people: string[]) => {
  let at = 0;
  const release = vi.fn(async () => {});
  return {
    release,
    pick: vi.fn(async () => ({
      userId: people[at++ % people.length] as string,
      chosen: { ruleId: "rule", calendar },
      release,
    })),
  };
};

describe("redistribution of waiting records", () => {
  it("waits for its interval, then gives the longest waiting one to the person first meant", async () => {
    const { owners, deps, wait } = await setup();
    expect(await owners()).toEqual(["bob", "dora", "dora"]);
    wait(29);
    expect(await redistribute(deps())).toBe(0);
    wait(1);
    expect(await redistribute(deps())).toBe(0);
    // The next day has room for one more.
    wait(24 * 60);
    expect(await redistribute(deps())).toBe(1);
    expect(await owners()).toEqual(["bob", "bob", "dora"]);
    expect(await redistribute(deps())).toBe(0);
  });

  it("asks the assignment rule for the next person with room", async () => {
    const { owners, deps, wait } = await setup({ to: "rule" });
    wait(30);
    expect(await redistribute(deps(turns("bob", "dora", "ann")))).toBe(1);
    expect(await owners()).toEqual(["bob", "ann", "dora"]);
  });

  it("lets the chosen people take turns once the longest time is over, whatever their limit", async () => {
    const { owners, deps, wait, records } = await setup();
    await records.create("Leads", { Last_Name: "Own", Company: "C", Owner: "ann" });
    wait(2 * 24 * 60);
    expect(await redistribute(deps())).toBe(2);
    expect(await owners()).toEqual(["bob", "carl", "ann"]);
  });

  it("never gives a record to somebody who left", async () => {
    const { clock, owners, deps, wait } = await setup();
    clock.members = ["admin", "ann", "dora"];
    wait(24 * 60);
    expect(await redistribute(deps())).toBe(0);
    wait(24 * 60);
    expect(await redistribute(deps())).toBe(2);
    expect(await owners()).toEqual(["bob", "ann", "ann"]);
  });

  it("rests while the threshold is off", async () => {
    const { owners, deps, wait, thresholds, saved } = await setup();
    await thresholds.setActive(saved.id, false);
    wait(3 * 24 * 60);
    expect(await redistribute(deps())).toBe(0);
    expect(await owners()).toEqual(["bob", "dora", "dora"]);
  });
});

describe("the end of a span", () => {
  const end = (from: string, amount: number, unit: Parameters<typeof spanEnd>[1]["unit"]) =>
    new Date(
      spanEnd(Date.parse(from), { amount, unit }, "Europe/Istanbul", {
        days: [1, 2, 3, 4, 5],
        holidays: new Set(["2026-03-16"]),
        start: "09:00",
        end: "18:00",
      }),
    ).toISOString();

  it("counts business hours over nights, weekends and holidays", () => {
    expect(end("2026-03-13T07:00:00Z", 2, "business_hours")).toBe("2026-03-13T09:00:00.000Z");
    // Friday 17:00 local time: one hour is left, then the weekend and a holiday.
    expect(end("2026-03-13T14:00:00Z", 3, "business_hours")).toBe("2026-03-17T08:00:00.000Z");
    expect(end("2026-03-14T10:00:00Z", 9, "business_hours")).toBe("2026-03-17T15:00:00.000Z");
    expect(end("2026-03-13T14:00:00Z", 1, "business_days")).toBe("2026-03-17T14:00:00.000Z");
    expect(end("2026-03-13T14:00:00Z", 90, "minutes")).toBe("2026-03-13T15:30:00.000Z");
  });
});
