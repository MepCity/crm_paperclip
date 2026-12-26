import { sql } from "drizzle-orm";
import type { Transaction } from "../tenancy/types";

/** Changes to working time and public booking commits take the same organization lock. */
export const bookingCalendarLockKey = (orgId: string) => `booking_calendar:${orgId}`;

export async function lockBookingCalendar(tx: Transaction, orgId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${bookingCalendarLockKey(orgId)}, 0))`,
  );
}
