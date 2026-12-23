import { createDb, type Database, poolSettingsFromEnv } from "@crm/db";
import { sql } from "drizzle-orm";
import { parseEnv } from "../env";
import { DEFAULT_ORGANIZATION_TIME_ZONE } from "../format";
import { DEFAULT_WEEK_START, type ThresholdCalendar } from "../records/thresholds";
import { joinOrgTransaction, outsideOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";
import { DEFAULT_WORK_DAYS, type WorkDays } from "./time";

let shared: Database | undefined;

/**
 * Rules run while the request that triggered them may still hold a connection, so they use a few
 * of their own: waiting for the shared pool there could block every request.
 */
const automationDb = (): Database =>
  (shared ??= createDb(parseEnv(process.env).DATABASE_URL, {
    ...poolSettingsFromEnv(process.env),
    max: 4,
  }));

/** The zone an organization counts its days in, whatever zone its members work in. */
export function organizationZone(orgId: string): Promise<string> {
  return automationTx(orgId, async (tx) => {
    const { rows } = await tx.execute(sql`SELECT time_zone FROM organizations WHERE id = ${orgId}`);
    return String(rows[0]?.time_zone ?? DEFAULT_ORGANIZATION_TIME_ZONE);
  });
}

/** How an organization counts its days and weeks, for assignment thresholds. */
export function thresholdCalendar(orgId: string): Promise<ThresholdCalendar> {
  return automationTx(orgId, async (tx) => {
    const { rows } = await tx.execute(
      sql`SELECT time_zone, business_hours FROM organizations WHERE id = ${orgId}`,
    );
    return calendarOf(rows[0]);
  });
}
export function calendarOf(row: Record<string, unknown> | undefined): ThresholdCalendar {
  const hours = row?.business_hours as { weekStartsOn?: number } | null | undefined;
  return {
    timeZone: String(row?.time_zone ?? DEFAULT_ORGANIZATION_TIME_ZONE),
    weekStartsOn: hours?.weekStartsOn ?? DEFAULT_WEEK_START,
  };
}

/** The days an organization works, as its business hours and holidays say. */
export function organizationWorkDays(orgId: string): Promise<WorkDays> {
  return automationTx(orgId, async (tx) => {
    const { rows } = await tx.execute(
      sql`SELECT business_hours, holidays FROM organizations WHERE id = ${orgId}`,
    );
    const hours = rows[0]?.business_hours as
      | { workDays: number[]; workStart: string; workEnd: string }
      | null
      | undefined;
    const holidays = (rows[0]?.holidays ?? []) as { date: string }[];
    return {
      ...(hours ? { start: hours.workStart, end: hours.workEnd } : {}),
      days: hours?.workDays ?? DEFAULT_WORK_DAYS.days,
      holidays: new Set(holidays.map(({ date }) => date)),
    };
  });
}

/**
 * A short transaction of its own in one organization, which jobs put on the queue inside `work`
 * join. `work` must not wait for a record write.
 */
export function automationTx<T>(orgId: string, work: (tx: Transaction) => Promise<T>): Promise<T> {
  return outsideOrg(() =>
    automationDb().transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.org_id', ${orgId}, true)`);
      return joinOrgTransaction(tx, orgId, work);
    }),
  );
}
