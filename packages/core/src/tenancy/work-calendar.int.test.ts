import { expect, it } from "vitest";
import { addTestMember, createTestOrganization } from "../testing";
import { removeMember, requireOrgContext } from "./index";
import {
  deleteHoliday,
  deleteHolidayList,
  deleteShift,
  getCompanyCalendar,
  getWorkCalendar,
  saveBusinessHours,
  saveHoliday,
  saveHolidayList,
  saveShift,
  shiftOf,
} from "./work-calendar";

const HOURS = { weekStartsOn: 0, workDays: [4, 1, 1], workStart: "08:00", workEnd: "24:00" };

it("keeps the working week and the holidays of an organization", async () => {
  const { ctx } = await createTestOrganization();
  expect(await getWorkCalendar(ctx.orgId)).toEqual({ hours: null, holidays: [] });
  await saveBusinessHours(ctx, HOURS);
  await expect(saveBusinessHours(ctx, { ...HOURS, workEnd: "07:00" })).rejects.toMatchObject({
    code: "validation",
  });
  const listId = await saveHolidayList(ctx, { name: "Holidays" });
  await saveHoliday(ctx, { listId, date: "2027-04-23", name: " Children's Day " });
  await saveHoliday(ctx, { listId, date: "2027-01-01", name: "New Year" });
  const saved = await getWorkCalendar(ctx.orgId);
  expect(saved.hours).toEqual({ ...HOURS, workDays: [1, 4] });
  expect(saved.holidays).toMatchObject([
    { date: "2027-01-01", name: "New Year" },
    { date: "2027-04-23", name: "Children's Day" },
  ]);
  await expect(
    saveHoliday(ctx, { listId, date: "2027-01-01", name: "Again" }),
  ).rejects.toMatchObject({
    fieldErrors: { date: [expect.anything()] },
  });
  await expect(saveHoliday(ctx, { listId, date: "2027-02-30", name: "" })).rejects.toMatchObject({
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
  const listId = crypto.randomUUID();
  await expect(
    saveHoliday(ctx, { listId, date: "2027-01-01", name: "New Year" }),
  ).rejects.toMatchObject({
    code: "permission_denied",
  });
  for (const change of [saveHolidayList(ctx, { name: "Mine" }), saveShift(ctx, SHIFT)])
    await expect(change).rejects.toMatchObject({ code: "permission_denied" });
});

const SHIFT = {
  name: "Early",
  workDays: [1, 4],
  workStart: "08:00",
  workEnd: "14:00",
  userIds: [] as string[],
};

it("takes somebody who is removed out of their shift at once", async () => {
  const { ctx, org } = await createTestOrganization();
  await saveBusinessHours(ctx, HOURS);
  const [gone, stays] = [await addTestMember(ctx, "member"), await addTestMember(ctx, "member")];
  const userIds = [gone.user.id, stays.user.id];
  await saveShift(ctx, { ...SHIFT, userIds });
  await saveShift(ctx, { ...SHIFT, name: "Late" });
  await removeMember(ctx, { userId: gone.user.id });
  const { shifts } = await getCompanyCalendar(org.id);
  expect(shifts.map((shift) => [shift.name, shift.userIds])).toEqual([
    ["Early", [stays.user.id]],
    ["Late", []],
  ]);
});

it("keeps holidays in named lists that all count", async () => {
  const { ctx } = await createTestOrganization();
  const offices = await saveHolidayList(ctx, { name: "Offices" });
  const shops = await saveHolidayList(ctx, { name: "Shops" });
  await expect(saveHolidayList(ctx, { name: " offices" })).rejects.toMatchObject({
    fieldErrors: { name: [expect.anything()] },
  });
  await saveHoliday(ctx, { listId: offices, date: "2027-01-01", name: "New Year" });
  await saveHoliday(ctx, { listId: shops, date: "2027-01-01", name: "New Year" });
  await saveHoliday(ctx, { listId: shops, date: "2027-02-01", name: "Stocktaking" });
  await saveHolidayList(ctx, { id: shops, name: "Stores" });
  expect((await getCompanyCalendar(ctx.orgId)).holidayLists).toEqual([
    { id: offices, name: "Offices" },
    { id: shops, name: "Stores" },
  ]);
  expect((await getWorkCalendar(ctx.orgId)).holidays).toHaveLength(3);
  await deleteHolidayList(ctx, shops);
  expect((await getWorkCalendar(ctx.orgId)).holidays).toMatchObject([{ listId: offices }]);
  await expect(
    saveHoliday(ctx, { listId: shops, date: "2027-03-01", name: "Late" }),
  ).rejects.toMatchObject({ code: "not_found" });
});

it("keeps shifts inside the business hours, one per person", async () => {
  const { ctx } = await createTestOrganization();
  const refused = (field: string) => ({ fieldErrors: { [field]: [expect.anything()] } });
  await expect(saveShift(ctx, SHIFT)).rejects.toMatchObject(refused("workDays"));
  await saveBusinessHours(ctx, HOURS);
  await expect(saveShift(ctx, { ...SHIFT, workDays: [2] })).rejects.toMatchObject(
    refused("workDays"),
  );
  // Someone who is not in the organization is left out.
  await saveShift(ctx, { ...SHIFT, userIds: [ctx.userId, crypto.randomUUID()] });
  const { shifts } = await getCompanyCalendar(ctx.orgId);
  expect(shiftOf(shifts, ctx.userId)).toMatchObject({ ...SHIFT, userIds: [ctx.userId] });
  await expect(
    saveShift(ctx, { ...SHIFT, name: "Late", userIds: [ctx.userId] }),
  ).rejects.toMatchObject(refused("userIds"));
  await expect(saveBusinessHours(ctx, { ...HOURS, workStart: "09:00" })).rejects.toMatchObject(
    refused("workStart"),
  );
  await deleteShift(ctx, shifts[0]?.id ?? "");
  await saveBusinessHours(ctx, { ...HOURS, workStart: "09:00" });
});
