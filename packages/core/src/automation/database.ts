import { createDb, type Database, poolSettingsFromEnv } from "@crm/db";
import { sql } from "drizzle-orm";
import { parseEnv } from "../env";
import { DEFAULT_ORGANIZATION_TIME_ZONE, type FiscalYearSettings } from "../format";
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

/** Undefined while the fiscal year is the calendar year. */
export function organizationFiscalYear(orgId: string): Promise<FiscalYearSettings | undefined> {
  return automationTx(orgId, async (tx) => {
    const { rows } = await tx.execute(
      sql`SELECT fiscal_year FROM organizations WHERE id = ${orgId}`,
    );
    return (rows[0]?.fiscal_year ?? undefined) as FiscalYearSettings | undefined;
  });
}

/** The days an organization works, as its business hours and holidays say. */
export function organizationWorkDays(orgId: string): Promise<WorkDays> {
  return automationTx(orgId, async (tx) => {
    const { rows } = await tx.execute(
      sql`SELECT business_hours, holidays FROM organizations WHERE id = ${orgId}`,
    );
    const hours = rows[0]?.business_hours as { workDays: number[] } | null | undefined;
    const holidays = (rows[0]?.holidays ?? []) as { date: string }[];
    return {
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
