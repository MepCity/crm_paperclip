import { schema } from "@crm/db";
import { eq, sql } from "drizzle-orm";
import { NotFoundError } from "../errors";
import { type BookingCalendar, DEFAULT_OPENING_HOURS } from "../records/booking";
import { withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";

/** The organization's opening hours, holidays and address, and absences that end after `from`. */
export function readBookingCalendar(ctx: OrgContext, from: Date): Promise<BookingCalendar> {
  return withOrg(ctx, async (tx) => {
    const [row] = await tx
      .select({
        timeZone: schema.organizations.timeZone,
        hours: schema.organizations.businessHours,
        holidays: schema.organizations.holidays,
        address: schema.organizations.companyAddress,
      })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, ctx.orgId));
    if (!row) throw new NotFoundError();
    const { rows } = await tx.execute(sql`
      SELECT user_id, starts_at, ends_at FROM calendar_unavailability
      WHERE organization_id = ${ctx.orgId} AND ends_at > ${from.toISOString()}::timestamptz`);
    return {
      timeZone: row.timeZone,
      hours: row.hours ?? DEFAULT_OPENING_HOURS,
      holidays: row.holidays.map(({ date }) => date),
      unavailable: rows.map((item) => ({
        userId: String(item.user_id),
        startsAt: new Date(item.starts_at as string | Date).toISOString(),
        endsAt: new Date(item.ends_at as string | Date).toISOString(),
      })),
      businessAddress: row.address ?? "",
    };
  });
}
