import type { FormatOptions } from "@crm/core/format";
import {
  CURRENCY_FIELD,
  type FieldDefinition,
  type FieldValue,
  recordCurrency,
} from "@crm/core/records";
import { AMOUNT_DECIMALS } from "@crm/core/records/line-items";

const FALLBACK = "TRY";

type Fields = Readonly<Record<string, FieldValue>> | undefined;

/** The format for the values of one record: its amounts are in the record's own currency. */
export function recordFormat(format: FormatOptions, fields: Fields): FormatOptions {
  const amountCurrency = recordCurrency(fields);
  return amountCurrency === format.amountCurrency ? format : { ...format, amountCurrency };
}

export const homeCurrencyCode = (format: FormatOptions) => format.homeCurrency ?? FALLBACK;
/** Totals and amounts of records without a currency are in the home currency. */
export const amountCurrencyCode = (format: FormatOptions) =>
  format.amountCurrency ?? homeCurrencyCode(format);

/** Decimals that documents are calculated with, as the server does it. */
export const homeDecimals = (format: FormatOptions) =>
  format.currencies?.[homeCurrencyCode(format)]?.decimalPlaces ?? AMOUNT_DECIMALS;

/** The sign beside an amount somebody types. */
export function currencySymbol(format: FormatOptions, fields?: Fields): string {
  const code = recordCurrency(fields) ?? homeCurrencyCode(format);
  return format.currencies?.[code]?.symbol ?? format.currencySymbols?.[code] ?? code;
}

/** The same sign, unless neither the record nor the organization has settled a currency. */
export const recordCurrencySymbol = (format: FormatOptions, fields: Fields) =>
  format.currencies ? currencySymbol(format, fields) : undefined;

/** Offers active currencies only; the one a record already has stays in its list. */
export function activeCurrencies(
  field: FieldDefinition,
  format: FormatOptions,
  value?: FieldValue,
): FieldDefinition {
  if (field.apiName !== CURRENCY_FIELD || field.custom || !format.currencies) return field;
  return {
    ...field,
    picklist: field.picklist?.filter(
      ({ storedValue }) =>
        storedValue === value || format.currencies?.[storedValue]?.isActive !== false,
    ),
  };
}
