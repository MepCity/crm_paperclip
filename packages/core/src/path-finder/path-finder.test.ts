import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { createFixtureRecordService } from "../records/fixture";
import { identifierHash, observeStages, visitsForEvent } from "./matching";
import { READY_PATH_FINDER } from "./model";

const records = createFixtureRecordService({
  orgId: randomUUID(),
  orgSlug: "path-finder",
  orgName: "Path Finder",
  userId: "member",
  role: "admin",
});

it("names only fields and values that the modules have", async () => {
  const unknown: string[] = [];
  for (const { name, module, filters, identifiers } of READY_PATH_FINDER.stages) {
    const { fields } = await records.getModule(module);
    for (const field of [...identifiers, ...filters.map((filter) => filter.field)])
      if (!fields.some(({ apiName }) => apiName === field)) unknown.push(`${name}: ${field}`);
    for (const { field, value } of filters)
      if (
        !fields
          .find(({ apiName }) => apiName === field)
          ?.picklist?.some(({ storedValue }) => storedValue === value)
      )
        unknown.push(`${name}: ${field} = ${value}`);
  }
  expect(unknown).toEqual([]);
  expect(new Set(READY_PATH_FINDER.stages.map(({ id }) => id)).size).toBe(
    READY_PATH_FINDER.stages.length,
  );
});

it("links exact normalized values and scopes Record Id to the same module and organization", () => {
  expect(identifierHash("one", "Leads", "Email", "  Key@Example.test ")).toBe(
    identifierHash("one", "Contacts", "Secondary_Email", "key@example.test"),
  );
  expect(identifierHash("one", "Leads", "Email", "key@example.test")).not.toBe(
    identifierHash("one", "Leads", "Email", "key@example"),
  );
  expect(identifierHash("one", "Leads", "Mobile", "(555) 0100", true)).toBe(
    identifierHash("one", "Accounts", "Phone", "555-0100", true),
  );
  expect(identifierHash("one", "Leads", "Phone", " () - ", true)).toBeUndefined();
  expect(identifierHash("one", "Leads", "id", "77")).not.toBe(
    identifierHash("one", "Contacts", "id", "77"),
  );
  expect(identifierHash("one", "Leads", "id", "77")).not.toBe(
    identifierHash("two", "Leads", "id", "77"),
  );
});

it("applies OR once per stage, checks layout and criteria, and ends a path independent of display order", async () => {
  const { fields } = await records.getModule("Leads");
  const definitions = new Map(fields.map((field) => [field.apiName, field]));
  const point = {
    id: "p",
    type: "record_edit" as const,
    module: "Leads",
    identifiers: ["Email"],
    layout: "standard",
    criteria: { field: "Lead_Status", comparator: "equal" as const, value: "Contacted" },
  };
  const stages = [
    {
      id: "end",
      name: "Closed",
      end: true,
      description: "",
      touchpoints: [{ ...point, criteria: null }],
    },
    {
      id: "other",
      name: "Other layout",
      end: false,
      description: "",
      touchpoints: [{ ...point, layout: "other" }],
    },
    {
      id: "open",
      name: "Contacted",
      end: false,
      description: "",
      touchpoints: [point, { ...point, id: "q" }],
    },
    {
      id: "wrong",
      name: "Another status",
      end: false,
      description: "",
      touchpoints: [
        {
          ...point,
          criteria: { ...point.criteria, value: "Lost Lead" },
        },
      ],
    },
  ];
  const observed = observeStages(
    "one",
    stages,
    {
      type: "record_edit",
      module: "Leads",
      layout: "standard",
      record: { id: "123", fields: { Lead_Status: "Contacted", Email: "key@example.test" } },
    },
    definitions,
    { userId: "member", now: new Date() },
  );
  expect(JSON.stringify(observed)).not.toContain("key@example.test");
  expect(visitsForEvent(observed).map(({ id, keys }) => [id, keys.length])).toEqual([
    ["open", 1],
    ["end", 1],
  ]);
});
