import { expect, it } from "vitest";
import { addTestMember, createTestOrganization } from "../testing";
import { requireOrgContext } from "./index";
import { deleteHoliday, getWorkCalendar, saveBusinessHours, saveHoliday } from "./work-calendar";

const HOURS = { weekStartsOn: 0, workDays: [4, 1, 1], workStart: "08:00", workEnd: "24:00" };

it("keeps the working week and the holidays of an organization", async () => {
  const { ctx } = await createTestOrganization();
  expect(await getWorkCalendar(ctx.orgId)).toEqual({ hours: null, holidays: [] });
  await saveBusinessHours(ctx, HOURS);
  await expect(saveBusinessHours(ctx, { ...HOURS, workEnd: "07:00" })).rejects.toMatchObject({
    code: "validation",
  });
  await saveHoliday(ctx, { date: "2027-04-23", name: " Children's Day " });
  await saveHoliday(ctx, { date: "2027-01-01", name: "New Year" });
  const saved = await getWorkCalendar(ctx.orgId);
  expect(saved.hours).toEqual({ ...HOURS, workDays: [1, 4] });
  expect(saved.holidays).toMatchObject([
    { date: "2027-01-01", name: "New Year" },
    { date: "2027-04-23", name: "Children's Day" },
  ]);
  await expect(saveHoliday(ctx, { date: "2027-01-01", name: "Again" })).rejects.toMatchObject({
    fieldErrors: { date: [expect.anything()] },
  });
  await expect(saveHoliday(ctx, { date: "2027-02-30", name: "" })).rejects.toMatchObject({
    fieldErrors: { date: [expect.anything()], name: [expect.anything()] },
  });
  await deleteHoliday(ctx, saved.holidays[0]?.id ?? "");
  expect((await getWorkCalendar(ctx.orgId)).holidays).toHaveLength(1);
});

it("refuses a member who may not manage the organization", async () => {
  const { ctx: admin, org } = await createTestOrganization();
  const member = await addTestMember(admin, "member");
  const ctx = await requireOrgContext(member.headers, org.slug);
  await expect(saveBusinessHours(ctx, HOURS)).rejects.toMatchObject({ code: "permission_denied" });
  await expect(saveHoliday(ctx, { date: "2027-01-01", name: "New Year" })).rejects.toMatchObject({
    code: "permission_denied",
  });
});
