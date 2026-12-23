import type { FieldDefinition } from "@crm/core/records";
import { describe, expect, it } from "vitest";
import { acceptedValue, sightOf } from "./values";

const field = (dataType: string, more: object = {}) =>
  ({
    apiName: "F",
    label: "F",
    dataType,
    required: false,
    readOnly: false,
    ...more,
  }) as unknown as FieldDefinition;
const picklist = [{ storedValue: "A" }, { storedValue: "B" }];

describe("values a script puts into a field", () => {
  it.each([
    ["text", "x", "x"],
    ["text", 5, undefined],
    ["text", { toString: "x" }, undefined],
    ["bigint", "12", "12"],
    ["bigint", 12, "12"],
    ["bigint", "1e5", undefined],
    ["integer", 1.5, undefined],
    ["double", Number.NaN, undefined],
    ["boolean", "true", undefined],
    ["date", "2026-02-10", "2026-02-10"],
    ["date", "10.02.2026", undefined],
    ["datetime", "2026-02-10T10:00:00Z", "2026-02-10T10:00:00.000Z"],
    ["datetime", "soon", undefined],
    ["text", "", null],
    ["picklist", null, null],
    ["subform", [], undefined],
  ])("%s: %j becomes %j", (type, value, expected) => {
    expect(acceptedValue(field(type), value)).toEqual(expected);
  });

  it("takes only options that exist and texts that fit", () => {
    expect(acceptedValue(field("picklist", { picklist }), "C")).toBeUndefined();
    expect(acceptedValue(field("picklist", { picklist }), "A")).toBe("A");
    expect(acceptedValue(field("multiselectpicklist", { picklist }), ["A", "A"])).toEqual(["A"]);
    expect(acceptedValue(field("multiselectpicklist", { picklist }), ["A", "C"])).toBeUndefined();
    expect(acceptedValue(field("text", { maxLength: 3 }), "long")).toBeUndefined();
  });

  it("tells a script nothing about fields it was not given", () => {
    const seen = sightOf([field("text", { readOnly: true })], { F: "x", Secret: "y" });
    expect(seen).toEqual({
      F: { label: "F", type: "text", value: "x", required: false, readOnly: true },
    });
  });
});
