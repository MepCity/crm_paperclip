import type { FieldDefinition, RecordData } from "@crm/core/records";
import { describe, expect, it } from "vitest";
import { buildMergeSearchCriteria, initialCriterionRows } from "./merge-criteria";

const field: FieldDefinition = {
  apiName: "Email",
  label: "Email",
  dataType: "email",
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: true,
  views: { view: true, create: true, edit: true, quickCreate: true },
};

const format = { locale: "tr-TR", timeZone: "Europe/Istanbul" };

describe("merge criteria", () => {
  it("compares the typed text as the kind of value the field stores", () => {
    const typed = (dataType: FieldDefinition["dataType"], value: string) =>
      buildMergeSearchCriteria(
        [{ id: "1", fieldApiName: "Own", comparator: "equal", value }],
        "and",
        [
          {
            ...field,
            apiName: "Own",
            dataType,
            picklist: [{ storedValue: "k1", displayValue: "KIRMIZI" }],
          },
        ],
        format,
      );
    expect(typed("double", "1.250,5")).toMatchObject({ value: 1250.5 });
    expect(typed("date", "01.03.2026")).toMatchObject({ value: "2026-03-01" });
    expect(typed("picklist", "KIRMIZI")).toMatchObject({ value: "k1" });
    expect(typed("double", "abc")).toMatchObject({ value: "abc" });
  });

  it("skips empty criterion values", () => {
    const rows = initialCriterionRows([field], { id: "1", fields: { Email: "x@test" } }, format);
    const withBlank = rows.map((row, index) => (index === 0 ? row : { ...row, value: "" }));
    expect(buildMergeSearchCriteria(withBlank, "and", [field], format)).toEqual({
      field: "Email",
      comparator: "contains",
      value: "x@test",
    });
  });

  it("combines active rows with group operator", () => {
    const source: RecordData = { id: "1", fields: { Email: "a", Company: "Acme" } };
    const rows = initialCriterionRows(
      [field, { ...field, apiName: "Company", label: "Company", dataType: "text" }],
      source,
      format,
    );
    const criteria = buildMergeSearchCriteria(rows, "or", [field], format);
    expect(criteria).toEqual({
      groupOperator: "or",
      group: [
        { field: "Email", comparator: "contains", value: "a" },
        { field: "Company", comparator: "contains", value: "Acme" },
      ],
    });
  });
});
