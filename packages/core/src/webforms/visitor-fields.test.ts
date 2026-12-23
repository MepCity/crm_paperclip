import { expect, it } from "vitest";
import type { EligibleField, WebformField } from "./types";
import { visitorFields } from "./visitor-fields";

const options = (...values: string[]) =>
  values.map((value) => ({ storedValue: value, displayValue: `${value} label` }));
const eligible = [
  {
    apiName: "Region",
    label: "Region",
    dataType: "picklist",
    required: false,
    picklistOptions: options("North", "South"),
    defaultValue: "South",
  },
  {
    apiName: "Town",
    label: "Town",
    dataType: "picklist",
    required: false,
    picklistOptions: options("Samsun", "Adana"),
    dependsOn: { parent: "Region", values: { North: ["Samsun"], South: ["Adana"] } },
  },
] as unknown as EligibleField[];
const field = (fieldApiName: string, extra: Partial<WebformField> = {}): WebformField => ({
  fieldApiName,
  label: fieldApiName,
  required: false,
  hidden: false,
  ...extra,
});
const town = (...fields: WebformField[]) =>
  visitorFields(fields, eligible).find(({ fieldApiName }) => fieldApiName === "Town")?.choices;

it("sends the mapping when the visitor fills in both lists", () => {
  expect(town(field("Region"), field("Town"))).toEqual({
    options: options("Samsun", "Adana"),
    dependsOn: { parent: "Region", values: { North: ["Samsun"], South: ["Adana"] } },
  });
});

it("narrows by a parent the visitor does not see, without telling of it", () => {
  expect(town(field("Region", { hidden: true, defaultValue: "North" }), field("Town"))).toEqual({
    options: options("Samsun"),
  });
  // Not on the form at all: the record will have the default of the field.
  expect(town(field("Town"))).toEqual({ options: options("Adana") });
});

it("leaves out hidden and deleted fields", () => {
  const sent = visitorFields(
    [field("Region", { hidden: true, defaultValue: "North" }), field("Gone"), field("Town")],
    eligible,
  );
  expect(sent.map(({ fieldApiName }) => fieldApiName)).toEqual(["Town"]);
  expect(JSON.stringify(sent)).not.toMatch(/Region|North/);
});
