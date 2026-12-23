import { schema } from "@crm/db";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../database";
import { ConflictError, errorText, NotFoundError, parseInput, ValidationError } from "../errors";
import { deleteForecasts, forecastsOfOtherCalendar } from "../forecasts/fiscal-change";
import { zonedDay } from "../format";
import {
  anchoredFiscalYear,
  CALENDAR_FISCAL_YEAR,
  daysInMonth,
  FISCAL_FORMATS,
  type FiscalYearInput,
  type FiscalYearSettings,
  fiscalSpan,
  fiscalSpanOf,
  isCalendarFiscalYear,
  periodsPerYear,
} from "../format/fiscal-year";
import { requireCurrentAdmin, withOrg } from "./index";
import type { OrgContext, Transaction } from "./types";

export type FiscalYearRecord = {
  settings: FiscalYearSettings;
  /** Null until somebody has chosen the fiscal year. */
  updatedBy: string | null;
  updatedAt: string | null;
};
/** How many fiscal years ahead a surplus week can be planned. */
export const SURPLUS_YEARS = 10;

const month = z.number().int().min(1).max(12);
const yearName = z.enum(["start", "end"]);
const fiscalYearInput = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("standard"), startMonth: month, yearName }),
  z
    .strictObject({
      kind: z.literal("custom"),
      format: z.enum(FISCAL_FORMATS),
      startMonth: month,
      startDay: z.number().int().min(1).max(31),
      yearName,
      periodNumbers: z.enum(["year", "quarter"]),
      surplusWeeks: z
        .array(z.strictObject({ year: z.number().int(), period: z.number().int().min(1).max(13) }))
        .max(100),
    })
    // A year cannot begin on a day that most years do not have.
    .refine((value) => value.startDay <= daysInMonth(value.startMonth), { path: ["startDay"] }),
]);

const columns = {
  settings: schema.organizations.fiscalYear,
  updatedBy: schema.organizations.fiscalYearUpdatedBy,
  updatedAt: schema.organizations.fiscalYearUpdatedAt,
  timeZone: schema.organizations.timeZone,
};
const record = (row: {
  settings: FiscalYearSettings | null;
  updatedBy: string | null;
  updatedAt: Date | null;
}): FiscalYearRecord => ({
  settings: row.settings ?? CALENDAR_FISCAL_YEAR,
  updatedBy: row.updatedBy,
  updatedAt: row.updatedAt?.toISOString() ?? null,
});

export async function getFiscalYear(orgId: string): Promise<FiscalYearRecord> {
  const [row] = await getDb()
    .select(columns)
    .from(schema.organizations)
    .where(eq(schema.organizations.id, orgId));
  if (!row) throw new NotFoundError();
  return record(row);
}

/** The settings an input stands for on `today`, given the ones used until now. */
export function resolveFiscalYear(
  input: FiscalYearInput,
  before: FiscalYearSettings,
  today: string,
): FiscalYearSettings {
  const settings = anchoredFiscalYear(input, before, today);
  if (settings.kind === "standard") return settings;
  const refuse = (key: string, fallback: string): never => {
    throw new ValidationError({ surplusWeeks: [errorText(key, fallback)] });
  };
  const weeks = settings.surplusWeeks;
  if (weeks.some((week) => week.period > periodsPerYear(settings)))
    refuse("surplusPeriod", "Choose a period of the fiscal year.");
  if (new Set(weeks.map((week) => week.year)).size !== weeks.length)
    refuse("surplusOnce", "A fiscal year can have one surplus week.");
  const same =
    before.kind === "custom" &&
    before.format === settings.format &&
    before.startMonth === settings.startMonth &&
    before.startDay === settings.startDay;
  const old = same ? before.surplusWeeks : [];
  const has = (list: typeof weeks, { year, period }: (typeof weeks)[number]) =>
    list.some((week) => week.year === year && week.period === period);
  // Days that have passed stay in the period they were counted in.
  const past = (calendar: FiscalYearSettings, week: (typeof weeks)[number]) =>
    fiscalSpan(calendar, "period", week.year, week.period).to < today;
  if (old.some((week) => past(before, week) && !has(weeks, week)))
    refuse("surplusPast", "The surplus week of a period that has ended cannot be changed.");
  const current = fiscalSpanOf(settings, "year", today).year;
  if (
    weeks.some(
      (week) =>
        !has(old, week) &&
        (past(settings, week) || week.year < current || week.year > current + SURPLUS_YEARS),
    )
  )
    refuse("surplusFuture", "Choose a period that has not ended yet.");
  return settings;
}

/** Whether both settings give every fiscal year, quarter and period the same days. */
export function sameFiscalCalendar(a: FiscalYearSettings, b: FiscalYearSettings): boolean {
  if (isCalendarFiscalYear(a) && isCalendarFiscalYear(b)) return true;
  const days = (settings: FiscalYearSettings) =>
    JSON.stringify(
      settings.kind === "standard"
        ? [settings.startMonth]
        : [
            settings.format,
            settings.startMonth,
            settings.startDay,
            settings.anchorYear,
            settings.surplusWeeks.map((week) => [week.year, week.period]),
          ],
    );
  return days(a) === days(b);
}

/** The checked settings an input leads to, and the forecasts that would lose their period. */
async function plan(tx: Transaction, ctx: OrgContext, input: FiscalYearInput, now: Date) {
  await requireCurrentAdmin(tx, ctx);
  const [org] = await tx
    .select(columns)
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.orgId))
    .for("update");
  if (!org) throw new NotFoundError();
  const before = org.settings ?? CALENDAR_FISCAL_YEAR;
  const settings = resolveFiscalYear(input, before, zonedDay(now, org.timeZone));
  const forecasts = sameFiscalCalendar(before, settings)
    ? []
    : await forecastsOfOtherCalendar(tx, ctx.orgId, before, settings);
  return { settings, forecasts };
}

/** How many forecasts saving this fiscal year deletes. */
export async function previewFiscalYear(
  ctx: OrgContext,
  value: FiscalYearInput,
  now: Date = new Date(),
): Promise<number> {
  const input = parseInput(fiscalYearInput, value);
  return withOrg(ctx, async (tx) => (await plan(tx, ctx, input, now)).forecasts.length);
}

/** Saves the fiscal year; `agreed` is the number of deleted forecasts the person was told. */
export async function saveFiscalYear(
  ctx: OrgContext,
  value: FiscalYearInput,
  now: Date = new Date(),
  agreed = 0,
): Promise<FiscalYearRecord> {
  const input = parseInput(fiscalYearInput, value);
  return withOrg(ctx, async (tx) => {
    const { settings, forecasts } = await plan(tx, ctx, input, now);
    if (forecasts.length !== agreed)
      throw new ConflictError(
        errorText("forecastEffect", "The forecasts have changed in the meantime. Check again."),
      );
    await deleteForecasts(tx, ctx.orgId, forecasts);
    const [saved] = await tx
      .update(schema.organizations)
      .set({
        fiscalYear: settings,
        fiscalYearUpdatedBy: ctx.userId,
        fiscalYearUpdatedAt: now,
        updatedAt: now,
      })
      .where(eq(schema.organizations.id, ctx.orgId))
      .returning(columns);
    return record(saved as NonNullable<typeof saved>);
  });
}
