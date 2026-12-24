import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { createFixtureRecordService } from "../records/fixture";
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
