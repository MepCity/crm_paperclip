import { type FormatOptions, formatCurrency, formatNumber } from "@crm/core/format";
import { currencySymbol, homeCurrencyCode, homeDecimals } from "@/lib/records/record-format";

/** ADR 0016 §5: single currency; the unit sits in the column header. */
export function formatMoney(
  value: number | null | undefined,
  format: FormatOptions,
  maximumFractionDigits = homeDecimals(format),
): string {
  const minimumFractionDigits = Math.min(homeDecimals(format), maximumFractionDigits);
  return formatNumber(value, { ...format, minimumFractionDigits, maximumFractionDigits });
}

export function formatOrderTotal(value: number, format: FormatOptions): string {
  const code = homeCurrencyCode(format);
  const currency = format.currencies?.[code] ?? {
    symbol: currencySymbol(format),
    prefixSymbol: true,
    decimalPlaces: homeDecimals(format),
    exchangeRate: 1,
    isActive: true,
  };
  return formatCurrency(value, code, {
    ...format,
    currencies: {
      [code]: { ...currency, decimalPlaces: value === 0 ? 0 : currency.decimalPlaces },
    },
  });
}
