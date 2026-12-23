import { type FormatOptions, formatNumber } from "@crm/core/format";
import { homeDecimals } from "@/lib/records/record-format";

/** ADR 0016 §5: single currency; the unit sits in the column header. */
export function formatMoney(
  value: number | null | undefined,
  format: FormatOptions,
  maximumFractionDigits = homeDecimals(format),
): string {
  const minimumFractionDigits = Math.min(homeDecimals(format), maximumFractionDigits);
  return formatNumber(value, { ...format, minimumFractionDigits, maximumFractionDigits });
}
