import { describe, expect, it, vi } from "vitest";
import { addTestMember, createTestOrganization } from "../testing";
import {
  getPersonalSettings,
  listMembers,
  requireOrgContext,
  savePersonalFormat,
  savePersonalNames,
  savePersonalProfile,
  storedNames,
} from "./index";

const nothing = {
  countryLocale: null,
  timeZone: null,
  dateFormat: null,
  timeFormat: null,
  numberFormat: null,
  distanceUnit: null,
};

const ZONE = "Europe/Istanbul";

describe("personal settings", () => {
  it("keeps the formats of one user and leaves everyone else on the organization's", async () => {
    const { ctx, org } = await createTestOrganization();
    const member = await addTestMember(ctx, "member");
    const other = await addTestMember(ctx, "member");
    await savePersonalFormat(member.user.id, {
      countryLocale: "US",
      timeZone: "America/New_York",
      dateFormat: "MM/dd/yyyy",
      timeFormat: 24,
      numberFormat: "comma-dot",
      distanceUnit: "km",
    });
    const mine = await requireOrgContext(member.headers, org.slug);
    expect(mine.timeZone).toBe("America/New_York");
    expect(mine.format).toEqual({
      datePattern: "MM/dd/yyyy",
      clock: 24,
      numberFormat: "comma-dot",
      nameOrder: null,
      nameSort: null,
      distanceUnit: "km",
    });
    const theirs = await requireOrgContext(other.headers, org.slug);
    expect(theirs.timeZone).toBe("Europe/Istanbul");
    expect(theirs.format).toEqual({
      datePattern: null,
      clock: null,
      numberFormat: null,
      nameOrder: null,
      nameSort: null,
      distanceUnit: null,
    });

    await savePersonalFormat(member.user.id, nothing);
    expect((await requireOrgContext(member.headers, org.slug)).format?.datePattern).toBeNull();
  });

  it("refuses a format that is not offered and stores nothing of it", async () => {
    const { ctx } = await createTestOrganization();
    for (const wrong of [
      { dateFormat: "yy/M" },
      { timeFormat: 13 },
      { numberFormat: "x" },
      { timeZone: "Mars/Base" },
      { countryLocale: "ZZ" },
      { distanceUnit: "league" },
    ])
      await expect(savePersonalFormat(ctx.userId, { ...nothing, ...wrong })).rejects.toMatchObject({
        code: "validation",
      });
    expect((await getPersonalSettings(ctx)).format).toEqual(nothing);
  });

  it("renames the user everywhere and keeps the details they typed", async () => {
    const { ctx } = await createTestOrganization();
    await savePersonalProfile(
      ctx.userId,
      {
        firstName: " Ayşe Nur ",
        lastName: "Yılmaz",
        phone: "+90 212 555 00 00",
        birthDate: "1990-05-04",
        city: "İzmir",
      },
      ZONE,
    );
    const saved = await getPersonalSettings(ctx);
    expect(saved.profile).toMatchObject({
      firstName: "Ayşe Nur",
      lastName: "Yılmaz",
      birthDate: "1990-05-04",
      city: "İzmir",
      fax: "",
    });
    expect((await listMembers(ctx)).map((member) => member.name)).toContain("Ayşe Nur Yılmaz");
  });

  it("shows names in the order one person chose, and only to that person", async () => {
    const { ctx, org } = await createTestOrganization();
    const member = await addTestMember(ctx, "member");
    await savePersonalProfile(ctx.userId, { firstName: "Ayşe Nur", lastName: "Yılmaz" }, ZONE);
    await savePersonalNames(member.user.id, {
      nameOrder: "last-salutation-first",
      nameSort: "last-first",
    });
    const theirs = await requireOrgContext(member.headers, org.slug);
    const named = async (reader: typeof ctx) =>
      (await listMembers(reader)).find(({ userId }) => userId === ctx.userId)?.name;
    expect(await named(theirs)).toBe("Yılmaz Ayşe Nur");
    // The two names never change places.
    for (const reader of [ctx, theirs])
      expect((await listMembers(reader)).find(({ userId }) => userId === ctx.userId)).toMatchObject(
        {
          firstName: "Ayşe Nur",
          lastName: "Yılmaz",
        },
      );
    expect(await named(storedNames(theirs))).toBe("Ayşe Nur Yılmaz");
    expect(await named(ctx)).toBe("Ayşe Nur Yılmaz");
    await expect(
      savePersonalNames(member.user.id, { nameOrder: "first", nameSort: null }),
    ).rejects.toMatchObject({ code: "validation" });
  });

  it("takes a birth date up to today, by the clock of the person", async () => {
    const { ctx } = await createTestOrganization();
    const save = (birthDate: string, timeZone: string) =>
      savePersonalProfile(ctx.userId, { lastName: "Yılmaz", birthDate }, timeZone);
    const refused = { fieldErrors: { birthDate: [expect.any(String)] } };
    try {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-10T21:30:00Z") });
      await save("2026-11-11", "Europe/Istanbul");
      await expect(save("2026-11-12", "Europe/Istanbul")).rejects.toMatchObject(refused);
      vi.setSystemTime(new Date("2026-11-11T03:30:00Z"));
      await save("2026-11-10", "America/Los_Angeles");
      await expect(save("2026-11-11", "America/Los_Angeles")).rejects.toMatchObject(refused);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks for a last name and a real past birth date", async () => {
    const { ctx } = await createTestOrganization();
    await expect(
      savePersonalProfile(
        ctx.userId,
        {
          firstName: "Ayşe",
          birthDate: "2990-01-01",
          website: "not a page",
          phone: "1".repeat(60),
        },
        ZONE,
      ),
    ).rejects.toMatchObject({
      fieldErrors: {
        lastName: [expect.any(String)],
        birthDate: [expect.any(String)],
        website: [expect.any(String)],
        phone: [expect.any(String)],
      },
    });
  });
});
