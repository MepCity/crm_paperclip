import { describe, expect, it } from "vitest";
import { NotFoundError, ValidationError } from "../errors";
import { addTestMember, createTestOrganization } from "../testing";
import { readBookingCalendar } from "./booking-calendar";
import { unavailability } from "./unavailability";

describe("calendar unavailability", () => {
  it("is shown to colleagues, stays inside the organization and only its owner removes it", async () => {
    const { ctx: admin } = await createTestOrganization();
    const member = (await addTestMember(admin, "member")).ctx;
    const { ctx: stranger } = await createTestOrganization();
    const added = await unavailability.add(member, {
      startsAt: "2026-12-24T09:00:00+03:00",
      endsAt: "2026-12-24T12:00:00+03:00",
      comments: " Doctor ",
    });
    expect(added).toMatchObject({
      userId: member.userId,
      startsAt: "2026-12-24T06:00:00.000Z",
      allDay: false,
      comments: "Doctor",
    });
    const day = ["2026-12-23T21:00:00.000Z", "2026-12-24T21:00:00.000Z"] as const;
    expect((await unavailability.list(admin, ...day)).map((entry) => entry.id)).toEqual([added.id]);
    expect((await unavailability.list(admin, ...day))[0]?.userName).not.toBe("");
    // Adjacent periods do not overlap the range.
    expect(await unavailability.list(admin, "2026-12-24T09:00:00.000Z", day[1])).toEqual([]);
    expect(await unavailability.list(stranger, ...day)).toEqual([]);
    await expect(unavailability.remove(admin, added.id)).rejects.toBeInstanceOf(NotFoundError);
    await unavailability.remove(member, added.id);
    expect(await unavailability.list(member, ...day)).toEqual([]);
  });

  it("refuses an end that is not after the start", async () => {
    const { ctx } = await createTestOrganization();
    const at = "2026-12-24T09:00:00.000Z";
    await expect(async () =>
      unavailability.add(ctx, { startsAt: at, endsAt: at }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("keeps members from being booked, in their own organization only", async () => {
    const { ctx: admin } = await createTestOrganization();
    const member = (await addTestMember(admin, "member")).ctx;
    const { ctx: stranger } = await createTestOrganization();
    const period = { startsAt: "2026-12-24T09:00:00.000Z", endsAt: "2026-12-24T12:00:00.000Z" };
    await unavailability.add(member, period);
    const calendar = await readBookingCalendar(admin, new Date("2026-12-24T11:00:00Z"));
    expect(calendar.unavailable).toEqual([{ userId: member.userId, ...period }]);
    expect(calendar.hours).toBeDefined();
    expect((await readBookingCalendar(admin, new Date(period.endsAt))).unavailable).toEqual([]);
    expect((await readBookingCalendar(stranger, new Date(0))).unavailable).toEqual([]);
  });
});
