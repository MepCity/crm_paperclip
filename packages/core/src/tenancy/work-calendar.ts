import { randomUUID } from "node:crypto";
import { schema } from "@crm/db";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { lockBookingCalendar } from "../calendar/booking-lock";
import { getDb } from "../database";
import { errorText, NotFoundError, parseInput, ValidationError } from "../errors";
import { isRecordDay } from "../format";
import { foldCase } from "../text";
import { requireCurrentAdmin, withOrg } from "./index";
import type { OrgContext, Transaction } from "./types";

/** A working week: days Sunday 0 … Saturday 6, times `HH:mm` with an end up to `24:00`. */
export type BusinessHours = {
  weekStartsOn: number;
  workDays: number[];
  workStart: string;
  workEnd: string;
};
/** One day nobody of the organization works, as `YYYY-MM-DD`, in one of the holiday lists. */
export type Holiday = { id: string; date: string; name: string; listId: string };
/** A null name is that of the list holidays went into before there were lists. */
export type HolidayList = { id: string; name: string | null };
/** Part of the business hours in which some people work; a person has one shift at most. */
export type Shift = {
  id: string;
  name: string;
  workDays: number[];
  workStart: string;
  workEnd: string;
  userIds: string[];
};
export type WorkCalendar = {
  /** Null until the organization has set them. */
  hours: BusinessHours | null;
  /** The days of every list, oldest first; two lists may name the same day. */
  holidays: Holiday[];
};
/** What the company settings show besides. */
export type CompanyCalendar = WorkCalendar & {
  holidayLists: HolidayList[];
  shifts: Shift[];
};

const MAX_HOLIDAYS = 500;
const MAX_HOLIDAY_LISTS = 50;
const MAX_SHIFTS = 100;
const weekday = z.number().int().min(0).max(6);
const times = {
  workDays: z.array(weekday).min(1).max(7),
  workStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  workEnd: z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/),
};
const hoursInput = z
  .strictObject({ weekStartsOn: weekday, ...times })
  .refine((value) => value.workEnd > value.workStart, { path: ["workEnd"] });
const shiftInput = z
  .strictObject({
    id: z.uuid().optional(),
    name: z.string().trim().max(100),
    ...times,
    userIds: z.array(z.uuid()).max(5000),
  })
  .refine((value) => value.workEnd > value.workStart, { path: ["workEnd"] });
const holidayListInput = z.strictObject({
  id: z.uuid().optional(),
  name: z.string().trim().max(100),
});
const holidayInput = z.strictObject({
  id: z.uuid().optional(),
  listId: z.uuid(),
  date: z.string().max(20),
  name: z.string().trim().max(100),
});

const columns = {
  hours: schema.organizations.businessHours,
  holidays: schema.organizations.holidays,
  holidayLists: schema.organizations.holidayLists,
  shifts: schema.organizations.shifts,
};
export async function getCompanyCalendar(orgId: string): Promise<CompanyCalendar> {
  const [row] = await getDb()
    .select(columns)
    .from(schema.organizations)
    .where(eq(schema.organizations.id, orgId));
  if (!row) throw new NotFoundError();
  return row;
}
export async function getWorkCalendar(orgId: string): Promise<WorkCalendar> {
  const [row] = await getDb()
    .select({ hours: columns.hours, holidays: columns.holidays })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, orgId));
  if (!row) throw new NotFoundError();
  return row;
}

/** The shift a person works in; without one the business hours count for them. */
export const shiftOf = (shifts: readonly Shift[], userId: string): Shift | undefined =>
  shifts.find((shift) => shift.userIds.includes(userId));

const required = () => [errorText("requiredField", "This field is required.")];
type Times = Pick<Shift, "workDays" | "workStart" | "workEnd">;
const isWithin = (shift: Times, hours: Times) =>
  shift.workDays.every((day) => hours.workDays.includes(day)) &&
  shift.workStart >= hours.workStart &&
  shift.workEnd <= hours.workEnd;
const daysOf = (days: readonly number[]) => [...new Set(days)].sort();

export async function saveBusinessHours(ctx: OrgContext, value: BusinessHours): Promise<void> {
  const hours = parseInput(hoursInput, value);
  await changeCalendar(ctx, ({ shifts }) => {
    const outside = shifts.find((shift) => !isWithin(shift, hours));
    if (outside)
      throw new ValidationError({
        workStart: [
          errorText(
            "shiftOutsideHours",
            `The shift "${outside.name}" would be outside these hours.`,
            {
              name: outside.name,
            },
          ),
        ],
      });
    return { businessHours: { ...hours, workDays: daysOf(hours.workDays) } };
  });
}

/** Adds a shift, or replaces the one with this id. */
export async function saveShift(
  ctx: OrgContext,
  value: Omit<Shift, "id"> & { id?: string },
): Promise<void> {
  const { id = randomUUID(), ...input } = parseInput(shiftInput, value);
  await changeCalendar(ctx, async ({ hours, shifts }, tx) => {
    const errors: Record<string, ReturnType<typeof errorText>[]> = {};
    const others = shifts.filter((shift) => shift.id !== id);
    if (value.id && others.length === shifts.length) throw new NotFoundError();
    if (!input.name) errors.name = required();
    else if (others.some((shift) => foldCase(shift.name) === foldCase(input.name)))
      errors.name = [errorText("shiftNameTaken", "Another shift has this name.")];
    if (!hours) errors.workDays = [errorText("shiftNeedsHours", "Set the business hours first.")];
    else if (!isWithin(input, hours))
      errors.workDays = [
        errorText("shiftWithinHours", "Choose days and times inside the business hours."),
      ];
    // People who left the organization fall out of its shifts.
    const members = new Set(
      (
        await tx
          .select({ id: schema.memberships.userId })
          .from(schema.memberships)
          .where(eq(schema.memberships.organizationId, ctx.orgId))
      ).map((member) => member.id),
    );
    const userIds = [...new Set(input.userIds)].filter((userId) => members.has(userId));
    if (userIds.some((userId) => shiftOf(others, userId)))
      errors.userIds = [errorText("shiftPersonTaken", "A person can be in one shift only.")];
    if (others.length >= MAX_SHIFTS)
      errors.name = [
        errorText("shiftLimit", `At most ${MAX_SHIFTS} shifts can be kept.`, { max: MAX_SHIFTS }),
      ];
    if (Object.keys(errors).length) throw new ValidationError(errors);
    const saved = { id, ...input, workDays: daysOf(input.workDays), userIds };
    return {
      shifts: value.id
        ? shifts.map((shift) => (shift.id === id ? saved : shift))
        : [...shifts, saved],
    };
  });
}

/** Takes a person out of the shifts; the caller holds the lock on the organization. */
export async function leaveShifts(tx: Transaction, orgId: string, userId: string): Promise<void> {
  const own = eq(schema.organizations.id, orgId);
  const [org] = await tx.select({ shifts: columns.shifts }).from(schema.organizations).where(own);
  if (!org || !shiftOf(org.shifts, userId)) return;
  const shifts = org.shifts.map((shift) => ({
    ...shift,
    userIds: shift.userIds.filter((id) => id !== userId),
  }));
  await tx.update(schema.organizations).set({ shifts }).where(own);
}

export async function deleteShift(ctx: OrgContext, id: string): Promise<void> {
  await changeCalendar(ctx, ({ shifts }) => ({
    shifts: shifts.filter((shift) => shift.id !== id),
  }));
}

/** Adds a list of holidays, or gives the one with this id another name. */
export async function saveHolidayList(
  ctx: OrgContext,
  value: { id?: string; name: string },
): Promise<string> {
  const { id = randomUUID(), name } = parseInput(holidayListInput, value);
  await changeCalendar(ctx, ({ holidayLists }) => {
    const refuse = (error: ReturnType<typeof errorText>) => {
      throw new ValidationError({ name: [error] });
    };
    if (value.id && !holidayLists.some((list) => list.id === id)) throw new NotFoundError();
    if (!name) throw new ValidationError({ name: required() });
    if (holidayLists.some((list) => list.id !== id && foldCase(list.name ?? "") === foldCase(name)))
      refuse(errorText("holidayListTaken", "Another list has this name."));
    if (!value.id && holidayLists.length >= MAX_HOLIDAY_LISTS)
      refuse(
        errorText("holidayListLimit", `At most ${MAX_HOLIDAY_LISTS} lists can be kept.`, {
          max: MAX_HOLIDAY_LISTS,
        }),
      );
    return {
      holidayLists: value.id
        ? holidayLists.map((list) => (list.id === id ? { id, name } : list))
        : [...holidayLists, { id, name }],
    };
  });
  return id;
}

/** Deletes a list with its holidays. */
export async function deleteHolidayList(ctx: OrgContext, id: string): Promise<void> {
  await changeCalendar(ctx, ({ holidays, holidayLists }) => ({
    holidayLists: holidayLists.filter((list) => list.id !== id),
    holidays: holidays.filter((holiday) => holiday.listId !== id),
  }));
}

/** Adds a holiday, or replaces the one with this id. */
export async function saveHoliday(
  ctx: OrgContext,
  value: Omit<Holiday, "id"> & { id?: string },
): Promise<void> {
  const { id, listId, date, name } = parseInput(holidayInput, value);
  const errors: Record<string, ReturnType<typeof errorText>[]> = {};
  if (!name) errors.name = required();
  if (!date) errors.date = required();
  else if (!isRecordDay(date)) errors.date = [errorText("holidayDate", "Enter a valid date.")];
  await changeCalendar(ctx, ({ holidays: list, holidayLists }) => {
    if (!holidayLists.some((known) => known.id === listId)) throw new NotFoundError();
    if (list.some((other) => other.id !== id && other.listId === listId && other.date === date))
      errors.date = [errorText("holidayTaken", "This day is already a holiday.")];
    if (Object.keys(errors).length) throw new ValidationError(errors);
    if (id && !list.some((other) => other.id === id)) throw new NotFoundError();
    if (!id && list.length >= MAX_HOLIDAYS)
      throw new ValidationError({
        date: [
          errorText("holidayLimit", `At most ${MAX_HOLIDAYS} holidays can be kept.`, {
            max: MAX_HOLIDAYS,
          }),
        ],
      });
    return {
      holidays: [
        ...list.filter((other) => other.id !== id),
        { id: id ?? randomUUID(), date, name, listId },
      ].sort((a, b) => a.date.localeCompare(b.date)),
    };
  });
}

export async function deleteHoliday(ctx: OrgContext, id: string): Promise<void> {
  await changeCalendar(ctx, ({ holidays }) => ({
    holidays: holidays.filter((holiday) => holiday.id !== id),
  }));
}

type CalendarColumns = Partial<
  Pick<
    typeof schema.organizations.$inferInsert,
    "businessHours" | "holidays" | "holidayLists" | "shifts"
  >
>;
/** One change at a time: each works on what the one before it left. */
async function changeCalendar(
  ctx: OrgContext,
  work: (calendar: CompanyCalendar, tx: Transaction) => CalendarColumns | Promise<CalendarColumns>,
) {
  await withOrg(ctx, async (tx: Transaction) => {
    await lockBookingCalendar(tx, ctx.orgId);
    await requireCurrentAdmin(tx, ctx);
    const own = eq(schema.organizations.id, ctx.orgId);
    const [org] = await tx.select(columns).from(schema.organizations).where(own).for("update");
    if (!org) throw new NotFoundError();
    await tx
      .update(schema.organizations)
      .set({ ...(await work(org, tx)), updatedAt: new Date() })
      .where(own);
  });
}
