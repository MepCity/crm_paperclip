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
