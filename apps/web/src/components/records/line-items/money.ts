import { type FormatOptions, formatNumber } from "@crm/core/format";

/** ADR 0016 §5: single currency; the unit sits in the column header. */
export function formatMoney(
  value: number | null | undefined,
  format: FormatOptions,
  maximumFractionDigits = 2,
): string {
  return formatNumber(value, { ...format, minimumFractionDigits: 2, maximumFractionDigits });
}
