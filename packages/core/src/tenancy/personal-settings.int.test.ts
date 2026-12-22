import { describe, expect, it } from "vitest";
import { addTestMember, createTestOrganization } from "../testing";
import {
  getPersonalSettings,
  listMembers,
  requireOrgContext,
  savePersonalFormat,
  savePersonalProfile,
} from "./index";

const nothing = {
  countryLocale: null,
  timeZone: null,
  dateFormat: null,
  timeFormat: null,
  numberFormat: null,
};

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
    });
    const mine = await requireOrgContext(member.headers, org.slug);
    expect(mine.timeZone).toBe("America/New_York");
    expect(mine.format).toEqual({
      datePattern: "MM/dd/yyyy",
      clock: 24,
      numberFormat: "comma-dot",
    });
    const theirs = await requireOrgContext(other.headers, org.slug);
    expect(theirs.timeZone).toBe("Europe/Istanbul");
    expect(theirs.format).toEqual({ datePattern: null, clock: null, numberFormat: null });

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
    ])
      await expect(savePersonalFormat(ctx.userId, { ...nothing, ...wrong })).rejects.toMatchObject({
        code: "validation",
      });
    expect((await getPersonalSettings(ctx)).format).toEqual(nothing);
  });

  it("renames the user everywhere and keeps the details they typed", async () => {
    const { ctx } = await createTestOrganization();
    await savePersonalProfile(ctx.userId, {
      firstName: " Ayşe Nur ",
      lastName: "Yılmaz",
      phone: "+90 212 555 00 00",
      birthDate: "1990-05-04",
      city: "İzmir",
    });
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

  it("asks for a last name and a real past birth date", async () => {
    const { ctx } = await createTestOrganization();
    await expect(
      savePersonalProfile(ctx.userId, {
        firstName: "Ayşe",
        birthDate: "2990-01-01",
        website: "not a page",
        phone: "1".repeat(60),
      }),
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
