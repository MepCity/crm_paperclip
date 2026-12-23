import type { FieldDefinition } from "@crm/core/records";
import { describe, expect, it } from "vitest";
import { massUpdateFieldsInLayoutOrder } from "@/components/records/list/mass-update-fields";
import { ruleMessages } from "./record-rules";

const field = (apiName: string, dataType: FieldDefinition["dataType"] = "text") =>
  ({ apiName, label: apiName, dataType, massUpdate: true }) as FieldDefinition;
const metadata = {
  apiName: "Leads",
  singularLabel: "Lead",
  pluralLabel: "Leads",
  businessCardFields: [],
  fields: [field("Amount", "double"), field("City"), field("Note")],
  layout: [
    { label: "All", columnCount: 1, columns: [["Amount", "City", "Note"]], fields: [] as string[] },
  ],
  validationRules: [
    {
      id: "r",
      field: "Amount",
      criteria: {
        groupOperator: "and" as const,
        group: [
          { field: "Amount", comparator: "less_than" as const, value: 100 },
          { field: "City", comparator: "equal" as const, value: "Izmir" },
        ],
      },
      message: "Too little",
      executesOn: "create_edit" as const,
    },
  ],
};
const viewer = { userId: "u", timeZone: "Europe/Istanbul" };
const all = new Set(["Amount", "City", "Note"]);
const bad = { Amount: 5, City: "Izmir", Note: null };

describe("validation rules in a form", () => {
  it("name the field and leave an old record alone until its rule is touched", () => {
    expect(ruleMessages(metadata, all, bad, undefined, viewer)).toEqual({ Amount: "Too little" });
    expect(ruleMessages(metadata, all, { ...bad, Note: "x" }, bad, viewer)).toEqual({});
    expect(ruleMessages(metadata, all, { ...bad, Amount: 6 }, bad, viewer)).toEqual({
      Amount: "Too little",
    });
    expect(ruleMessages(metadata, all, { ...bad, Amount: 100 }, bad, viewer)).toEqual({});
  });

  it("leave a rule to the server when the form does not hold all of its fields", () => {
    expect(ruleMessages(metadata, new Set(["Amount"]), bad, undefined, viewer)).toEqual({});
  });

  it("keep their fields out of the mass update list", () => {
    expect(massUpdateFieldsInLayoutOrder(metadata).map((item) => item.apiName)).toEqual(["Note"]);
  });
});
