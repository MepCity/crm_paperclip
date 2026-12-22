import type { FieldDefinition } from "@crm/core/records";
import { expect, it } from "vitest";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { activeCurrencies, currencySymbol, recordFormat } from "./record-format";
import { valueText } from "./value-text";

const money = { apiName: "Amount", dataType: "currency" } as FieldDefinition;
const look = { exchangeRate: 1, isActive: true, decimalPlaces: 2 };
const format = {
  ...DEFAULT_FORMAT,
  homeCurrency: "EUR",
  currencies: {
    EUR: { ...look, symbol: "€", prefixSymbol: false },
    USD: { ...look, symbol: "$", prefixSymbol: true },
    JPY: { ...look, symbol: "¥", prefixSymbol: true, decimalPlaces: 0, isActive: false },
  },
};
const shown = (fields: Record<string, string>, value = -1234.5) =>
  valueText(money, value, {}, recordFormat(format, fields));

it("shows an amount in the currency of its record, and in the home currency otherwise", () => {
  expect(shown({ Currency: "USD" })).toBe("-$1,234.50");
  expect(shown({ Currency: "JPY" }, 1234)).toBe("¥1,234");
  expect(shown({}, 1234.5)).toBe("1,234.50 €");
  expect(currencySymbol(format, { Currency: "USD" })).toBe("$");
  expect(currencySymbol(format)).toBe("€");
});

it("offers active currencies and the one a record already has", () => {
  const field = {
    apiName: "Currency",
    dataType: "picklist",
    picklist: ["EUR", "USD", "JPY"].map((code) => ({ displayValue: code, storedValue: code })),
  } as unknown as FieldDefinition;
  const codes = (value?: string) =>
    activeCurrencies(field, format, value).picklist?.map((option) => option.storedValue);
  expect(codes()).toEqual(["EUR", "USD"]);
  expect(codes("JPY")).toEqual(["EUR", "USD", "JPY"]);
});
