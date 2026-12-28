import type { FieldDefinition } from "@crm/core/records";
import { expect, it } from "vitest";
import { valueText } from "./value-text";

const field: FieldDefinition = {
  apiName: "Calculated_Value",
  label: "Calculated Value",
  dataType: "double",
  required: false,
  readOnly: true,
  unique: false,
  massUpdate: false,
  views: { view: true, create: false, edit: false, quickCreate: false },
  decimalPlaces: 3,
  formula: { expression: "81250", blank: "zero" },
};

it.each([
  ["tr-TR", 81250, "81.250"],
  ["en-US", 81250, "81,250"],
  ["tr-TR", -81250.125, "-81.250,125"],
  ["en-US", -81250.1, "-81,250.1"],
  ["en-US", 81250.1259, "81,250.126"],
])("formats a decimal formula in %s with value %s", (locale, value, expected) => {
  expect(valueText(field, value, {}, { locale, timeZone: "UTC" })).toBe(expected);
});

it("uses the reader's separators and keeps typed decimals, integers and percentages ungrouped", () => {
  const format = {
    locale: "en-US",
    language: "tr",
    timeZone: "UTC",
    groupSeparator: ".",
    decimalSeparator: ",",
  };
  expect(valueText(field, 81250.5, {}, format)).toBe("81.250,5");
  expect(valueText({ ...field, formula: undefined }, 81250.5, {}, format)).toBe("81250,5");
  expect(valueText({ ...field, dataType: "integer" }, 81250, {}, format)).toBe("81250");
  expect(valueText({ ...field, percent: true }, 81250.5, {}, format)).toBe("%81250,5");
});

it("lets exports and email keep the original decimal formula text", () => {
  const format = { locale: "tr-TR", timeZone: "UTC" };
  expect(valueText(field, -125000.25, {}, format, { groupFormulaDecimals: false })).toBe(
    "-125000,25",
  );
  expect(valueText(field, -125000.25, {}, format, { groupFormulaDecimals: true })).toBe(
    "-125.000,25",
  );
});

it("formats a currency formula with the document amount format", () => {
  const format = { locale: "tr-TR", timeZone: "UTC", amountFormat: "symbolAfter" } as const;
  const money = { ...field, dataType: "currency" } as const;
  expect(valueText(money, -1250.5, {}, format)).toBe("-1.250,50 ₺");
  expect(valueText(money, null, {}, format)).toBeNull();
});

it("can show the calendar day of an instant in the reader's zone", () => {
  const format = { locale: "tr-TR", timeZone: "Europe/Istanbul", datePattern: "dd.MM.yyyy" };
  const dateTime = { ...field, dataType: "datetime" } as const;
  const instant = "2026-06-12T22:30:00Z";
  expect(valueText(dateTime, instant, {}, format, { dateOnly: "reader" })).toBe("13.06.2026");
  expect(valueText(dateTime, instant, {}, format, { dateOnly: true })).toBe("12.06.2026");
  expect(valueText(dateTime, instant, {}, { ...format, clock: 24 })).toBe("13.06.2026 01:30");
});
