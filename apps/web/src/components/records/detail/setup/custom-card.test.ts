import type { FieldDefinition, ModuleMetadata, RecordData } from "@crm/core/records";
import { describe, expect, it } from "vitest";
import { businessCardFields } from "./custom-card";

const field = (apiName: string, view = true) =>
  ({ apiName, label: apiName, views: { view } }) as FieldDefinition;
const module = {
  businessCardFields: ["Owner", "Phone"],
  fields: [field("Owner"), field("Phone"), field("Secret", false), field("City")],
} as unknown as ModuleMetadata;
const record: RecordData = { id: "1", fields: { Owner: "u", Phone: "1", Secret: "x", City: null } };
/** As the module screens do it: the names of the metadata, or a list of their own without any. */
const build = (
  { businessCardFields: names, fields }: ModuleMetadata,
  { fields: values }: RecordData,
) =>
  (names.length ? names : ["Owner"]).flatMap((name) =>
    name === "City"
      ? []
      : fields
          .filter(({ apiName, views }) => apiName === name && views.view)
          .map((found) => ({
            field: found,
            value: values[name] ?? null,
            ...(name === "Phone" ? { callAction: true } : {}),
          })),
  );
const names = (metadata: ModuleMetadata) =>
  businessCardFields(build, metadata, record).map((entry) => entry.field.apiName);

describe("business card fields", () => {
  it("leaves the card to the module until somebody customizes it", () => {
    expect(names(module)).toEqual(["Owner", "Phone"]);
    expect(names({ ...module, businessCardFields: [] })).toEqual(["Owner"]);
  });

  it("shows exactly the chosen fields, also those the module does not know", () => {
    const custom = {
      ...module,
      businessCard: { shown: true },
      businessCardFields: ["City", "Phone", "Secret", "Gone"],
    };
    expect(businessCardFields(build, custom, record)).toMatchObject([
      { field: { apiName: "City" }, value: null },
      { field: { apiName: "Phone" }, callAction: true },
    ]);
    expect(names(custom)).toEqual(["City", "Phone"]);
    expect(names({ ...custom, businessCardFields: [] })).toEqual([]);
    expect(names({ ...custom, businessCard: { shown: false } })).toEqual([]);
  });
});
