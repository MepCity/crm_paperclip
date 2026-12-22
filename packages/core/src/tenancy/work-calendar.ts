import { randomUUID } from "node:crypto";
import { schema } from "@crm/db";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../database";
import { errorText, NotFoundError, parseInput, ValidationError } from "../errors";
import { isRecordDay } from "../format";
import { requireCurrentAdmin, withOrg } from "./index";
import type { OrgContext, Transaction } from "./types";

/** A working week: days Sunday 0 … Saturday 6, times `HH:mm` with an end up to `24:00`. */
export type BusinessHours = {
  weekStartsOn: number;
  workDays: number[];
  workStart: string;
  workEnd: string;
};
/** One day nobody of the organization works, as `YYYY-MM-DD`. */
export type Holiday = { id: string; date: string; name: string };
export type WorkCalendar = {
  /** Null until the organization has set them. */
  hours: BusinessHours | null;
  /** Oldest first. */
  holidays: Holiday[];
};

const MAX_HOLIDAYS = 500;
const weekday = z.number().int().min(0).max(6);
const hoursInput = z
  .strictObject({
    weekStartsOn: weekday,
    workDays: z.array(weekday).min(1).max(7),
    workStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    workEnd: z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/),
  })
  .refine((value) => value.workEnd > value.workStart, { path: ["workEnd"] });
const holidayInput = z.strictObject({
  id: z.uuid().optional(),
  date: z.string().max(20),
  name: z.string().trim().max(100),
});

export async function getWorkCalendar(orgId: string): Promise<WorkCalendar> {
  const [row] = await getDb()
    .select({
      hours: schema.organizations.businessHours,
      holidays: schema.organizations.holidays,
    })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, orgId));
  if (!row) throw new NotFoundError();
  return row;
}

export async function saveBusinessHours(ctx: OrgContext, value: BusinessHours): Promise<void> {
  const hours = parseInput(hoursInput, value);
  await withOrg(ctx, async (tx) => {
    await requireCurrentAdmin(tx, ctx);
    await tx
      .update(schema.organizations)
      .set({
        businessHours: { ...hours, workDays: [...new Set(hours.workDays)].sort() },
        updatedAt: new Date(),
      })
      .where(eq(schema.organizations.id, ctx.orgId));
  });
}

/** Adds a holiday, or replaces the one with this id. */
export async function saveHoliday(
  ctx: OrgContext,
  value: Omit<Holiday, "id"> & { id?: string },
): Promise<void> {
  const { id, date, name } = parseInput(holidayInput, value);
  const errors: Record<string, ReturnType<typeof errorText>[]> = {};
  if (!name) errors.name = [errorText("requiredField", "This field is required.")];
  if (!date) errors.date = [errorText("requiredField", "This field is required.")];
  else if (!isRecordDay(date)) errors.date = [errorText("holidayDate", "Enter a valid date.")];
  await changeHolidays(ctx, (list) => {
    if (list.some((other) => other.id !== id && other.date === date))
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
    return [
      ...list.filter((other) => other.id !== id),
      { id: id ?? randomUUID(), date, name },
    ].sort((a, b) => a.date.localeCompare(b.date));
  });
}

export async function deleteHoliday(ctx: OrgContext, id: string): Promise<void> {
  await changeHolidays(ctx, (list) => list.filter((holiday) => holiday.id !== id));
}

async function changeHolidays(ctx: OrgContext, work: (list: Holiday[]) => Holiday[]) {
  await withOrg(ctx, async (tx: Transaction) => {
    await requireCurrentAdmin(tx, ctx);
    const [org] = await tx
      .select({ holidays: schema.organizations.holidays })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, ctx.orgId))
      .for("update");
    if (!org) throw new NotFoundError();
    await tx
      .update(schema.organizations)
      .set({ holidays: work(org.holidays), updatedAt: new Date() })
      .where(eq(schema.organizations.id, ctx.orgId));
  });
}
