import type { FieldValue } from "./contract";
import { roundMoneyTwoDecimals } from "./rounding";

/**
 * Currencies of an organization. Client-safe.
 *
 * A rate says what one unit is worth in the home currency (1 USD = 42.50 TRY). A record keeps the
 * rate it was saved with, so a new rate never changes the value of what was recorded before.
 */
export interface OrganizationCurrency {
  isoCode: string;
  /** English name with the code, such as `Turkish Lira - TRY`. */
  name: string;
  symbol: string;
  prefixSymbol: boolean;
  decimalPlaces: number;
  /** Units of the home currency for one unit; always 1 for the home currency. */
  exchangeRate: number;
  isActive: boolean;
  isBase: boolean;
}
export interface StoredCurrency extends OrganizationCurrency {
  createdBy: string;
  createdTime: string;
  modifiedBy: string;
  modifiedTime: string;
}

/** Used until an organization confirms its home currency. */
export const PROPOSED_HOME_CURRENCY: OrganizationCurrency = {
  isoCode: "TRY",
  name: "Turkish Lira - TRY",
  symbol: "TL",
  prefixSymbol: true,
  decimalPlaces: 2,
  exchangeRate: 1,
  isActive: true,
  isBase: true,
};

/** API names of the fields a module gets once the organization has a second currency. */
export const CURRENCY_FIELD = "Currency";
export const EXCHANGE_RATE_FIELD = "Exchange_Rate";
/** Fields the server adds and keeps; administrators cannot remove or redefine them. */
export const SYSTEM_FIELD_PREFIX = "system:";
export const isSystemFieldId = (id: string) => id.startsWith(SYSTEM_FIELD_PREFIX);

/** Decimals of the currency by ISO 4217, as the runtime knows them. */
export function currencyDecimals(isoCode: string): number {
  try {
    return (
      new Intl.NumberFormat("en", { style: "currency", currency: isoCode }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

type Fields = Readonly<Record<string, FieldValue | undefined>>;
/** The currency a record is kept in; undefined stands for the home currency. */
export function recordCurrency(fields: Fields | undefined): string | undefined {
  const code = fields?.[CURRENCY_FIELD];
  return typeof code === "string" && /^[A-Z]{3}$/.test(code) ? code : undefined;
}
/** An amount of the record in the home currency, at the rate the record was saved with. */
export function homeAmount(fields: Fields, amount: number): number {
  const rate = fields[EXCHANGE_RATE_FIELD];
  return typeof rate === "number" && rate !== 1 ? roundMoneyTwoDecimals(amount * rate) : amount;
}
