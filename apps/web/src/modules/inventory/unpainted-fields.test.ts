import type { FieldDefinition } from "@crm/core/records";
import { expect, test } from "vitest";
import { madeScreenDefinition } from "../made/definition";
import { buildInventoryDetailSections } from "./detail-sections";

const field = (apiName: string, custom = false) =>
  ({
    apiName,
    label: apiName,
    dataType: "text",
    views: { view: true },
    ...(custom ? { custom } : {}),
  }) as FieldDefinition;
const { unpainted } = madeScreenDefinition("CustomModule1").detail;

test("the page of a made module leaves out the times, the tag and the record id", () => {
  for (const name of ["Created_Time", "Modified_Time", "Last_Activity_Time", "Tag", "id"])
    expect(unpainted?.(field(name)), name).toBe(true);
  for (const name of ["Name", "Owner", "Created_By", "Modified_By", "Email"])
    expect(unpainted?.(field(name)), name).toBe(false);
  // A field of the organization is always drawn, whatever its name.
  expect(unpainted?.(field("Site_Coordinates", true))).toBe(false);
});

test("the sections that a print and a design start from keep them", () => {
  const names = ["Created_By", "Created_Time", "id"];
  const sections = buildInventoryDetailSections(
    {
      apiName: "CustomModule1",
      singularLabel: "Machine",
      pluralLabel: "Machines",
      businessCardFields: [],
      fields: names.map((name) => field(name)),
      layout: [
        { label: "Machine Information", columnCount: 2, fields: names, columns: [names, []] },
      ],
    },
    { id: "1", fields: { Created_By: "a", Created_Time: "2027-01-01T00:00:00Z", id: "1" } },
  );
  expect(sections[0]?.fields.map((entry) => entry.field.apiName)).toEqual(names);
});
