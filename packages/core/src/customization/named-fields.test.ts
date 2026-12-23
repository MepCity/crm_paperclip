import { describe, expect, it } from "vitest";
import { namedFields } from "./named-fields";

const names = (...args: Parameters<typeof namedFields>) => [...namedFields(...args)].sort();

describe("fields named by a definition", () => {
  it("reads conditions, field lists and values to set at any depth", () => {
    expect(
      names(
        [
          { criteria: { any: [{ all: [{ field: "Zone", operator: "is", value: "Email" }] }] } },
          { type: "field_update", field: "Rating", value: { field: "Fax" } },
          { columns: ["Company", "City"], dateField: "Day" },
        ],
        "Leads",
      ),
    ).toEqual(["Leads.City", "Leads.Company", "Leads.Day", "Leads.Rating", "Leads.Zone"]);
  });

  it("follows the module that a part of the definition names", () => {
    expect(names([{ module: "Deals", fields: ["Zone"] }, { field: "Zone" }], "Leads")).toEqual([
      "Deals.Zone",
      "Leads.Zone",
    ]);
  });

  it("reads merge texts, with or without a module", () => {
    expect(names({ subject: `\${Zone} / \${Accounts.Region}` }, "Leads")).toEqual([
      "Accounts.Region",
      "Leads.Zone",
    ]);
  });

  it("reads the field behind the name of a source, and only behind a known one", () => {
    const sources = new Map([["current", "Leads"]]);
    expect(
      names({ ref: "current.Zone", values: ["current.City", "a.b"] }, null, { sources }),
    ).toEqual(["Leads.City", "Leads.Zone"]);
  });
});
