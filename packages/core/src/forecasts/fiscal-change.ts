import { sql } from "drizzle-orm";
import { type FiscalYearSettings, fiscalSpan } from "../format/fiscal-year";
import type { Transaction } from "../tenancy/types";

/**
 * Forecasts that a changed fiscal year deletes: all of them, archived ones too. When only surplus
 * weeks change, those whose days stay the same are kept.
 */
export async function forecastsOfOtherCalendar(
  tx: Transaction,
  orgId: string,
  before: FiscalYearSettings,
  after: FiscalYearSettings,
): Promise<string[]> {
  const { rows } = await tx.execute(sql`
    SELECT id, unit, fiscal_year, number, from_day::text AS from_day, to_day::text AS to_day
    FROM forecasts WHERE organization_id = ${orgId}`);
  const weeksOnly =
    before.kind === "custom" &&
    after.kind === "custom" &&
    before.format === after.format &&
    before.startMonth === after.startMonth &&
    before.startDay === after.startDay;
  return rows
    .filter((row) => {
      if (!weeksOnly) return true;
      const unit = row.unit as "period" | "quarter";
      const { from, to } = fiscalSpan(after, unit, Number(row.fiscal_year), Number(row.number));
      return from !== row.from_day || to !== row.to_day;
    })
    .map((row) => String(row.id));
}

export async function deleteForecasts(
  tx: Transaction,
  orgId: string,
  ids: readonly string[],
): Promise<void> {
  if (!ids.length) return;
  const list = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  await tx.execute(sql`DELETE FROM forecasts WHERE organization_id = ${orgId} AND id IN (${list})`);
}
