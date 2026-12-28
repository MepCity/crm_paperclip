import type { FieldDefinition } from "@crm/core/records";
import { expect, it } from "vitest";
import { translator } from "@/i18n/catalogs";
import { createMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { createReportPresenter } from "./present";

it("groups decimal formula results on screen and keeps the previous export text", () => {
  const field: FieldDefinition = {
    apiName: "Calculated_Value",
    label: "Calculated Value",
    dataType: "double",
    required: false,
    readOnly: true,
    massUpdate: false,
    unique: false,
    views: { view: true, create: false, edit: false, quickCreate: false },
    decimalPlaces: 2,
    formula: { expression: "81250", blank: "zero" },
  };
  const t = translator("tr");
  const presenter = createReportPresenter(
    { module: "Contacts", ownerNames: {}, currency: null },
    t,
    createMetadataDisplayAdapter(t, "tr"),
    { locale: "tr-TR", timeZone: "UTC" },
  );
  expect(presenter.cell(field, 81250)).toBe("81.250");
  expect(presenter.aggregateValue({ field, function: "sum" }, 81250)).toBe("81.250");
  expect(presenter.forExport().aggregateValue({ field, function: "sum" }, 81250)).toBe("81250");
});
