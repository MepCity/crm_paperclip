import { expect, it } from "vitest";
import type { RecordData } from "./contract";
import { evaluatePortalSelect, type PortalSelectSource } from "./portal-select";

it("does not tell a customer the name of a record in a module of the organization's own", () => {
  const link = (module: string) => ({ module, id: "9" });
  const rows: Record<string, RecordData[]> = {
    Contacts: [{ id: "1", fields: {} }],
    Cases: [
      {
        id: "2",
        fields: { Related_To: { module: "Contacts", id: "1" }, Own: link("CustomModule1") },
      },
      { id: "3", fields: { Related_To: { module: "Contacts", id: "1" }, Own: link("Products") } },
    ],
    CustomModule1: [{ id: "9", fields: {} }],
    Products: [{ id: "9", fields: {} }],
  };
  const source: PortalSelectSource = {
    rows: (module) => rows[module] ?? [],
    get: (module, id) => rows[module]?.find((row) => row.id === id),
    displayName: (module) => `A ${module}`,
    fields: () => new Map([["Own", { apiName: "Own" } as never]]),
    matches: () => true,
    sort: (records) => records,
  };
  const read = (search?: string) =>
    evaluatePortalSelect(source, "1", {
      module: "Cases",
      proof: { op: "eq", field: "Related_To", ref: "contact" },
      columns: ["Own"],
      ...(search ? { search: { text: search, fields: ["Own"] } } : {}),
      sort: { field: "id", order: "asc" },
      page: 1,
      perPage: 10,
      linkProofs: {},
    }).records.map(({ fields }) => fields.Own);
  expect(read()).toEqual([null, { name: "A Products" }]);
  expect(read("CustomModule")).toEqual([]);
});
