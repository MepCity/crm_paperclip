import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { createFixtureRecordService } from "./index";

it("appends only a matching null group, includes zero sums, search and tenant isolation", async () => {
  const make = () =>
    createFixtureRecordService({
      orgId: randomUUID(),
      orgSlug: "summary",
      orgName: "Summary",
      userId: "summary-user",
      role: "admin",
    });
  const service = make();
  const query = {
    viewId: "all-leads",
    groupBy: "Lead_Status",
    sum: "Annual_Revenue",
    search: "Summary unique",
    filters: { field: "Company", comparator: "equal" as const, value: "Summary company" },
  };
  const empty = await service.summarize("Leads", query);
  expect(empty.every((group) => group.count === 0 && group.sum === 0 && group.value !== null)).toBe(
    true,
  );
  await service.create("Leads", {
    Last_Name: "Summary unique",
    Company: "Summary company",
    Lead_Status: null,
    Annual_Revenue: 12.34,
  });
  await service.create("Leads", {
    Last_Name: "Excluded",
    Company: "Summary company",
    Lead_Status: null,
    Annual_Revenue: 100,
  });
  const groups = await service.summarize("Leads", query);
  expect(groups.at(-1)).toEqual({ value: null, count: 1, sum: 12.34 });
  expect(groups.slice(0, -1)).toEqual(empty);
  expect(await service.count("Leads", query)).toBe(1);
  expect((await service.list("Leads", { ...query, page: 1, perPage: 100 })).records).toHaveLength(
    1,
  );
  expect(await make().summarize("Leads", query)).toEqual(empty);
});

it("groups by the period of a date, by user and by yes/no, and measures more than a sum", async () => {
  const service = createFixtureRecordService({
    orgId: randomUUID(),
    orgSlug: "summary-periods",
    orgName: "Summary periods",
    userId: "summary-periods-user",
    role: "admin",
  });
  const marker = "Summary period marker";
  const add = (Closing_Date: string, Amount: number | null) =>
    service.create("Deals", {
      Deal_Name: "Period",
      Next_Step: marker,
      Account_Name: { module: "Accounts", id: "500000000000000000" },
      Closing_Date,
      Stage: "Qualification",
      Amount,
    });
  await add("2026-12-14", 10);
  await add("2026-12-20", 30);
  await add("2027-01-04", null);
  const run = (query: Partial<Parameters<typeof service.summarize>[1]>) =>
    service.summarize("Deals", {
      viewId: "all-deals",
      groupBy: "Closing_Date",
      filters: { field: "Next_Step", comparator: "equal", value: marker },
      ...query,
    });
  const totals = async (query: Parameters<typeof run>[0]) =>
    (await run(query)).map(({ value, count, sum }) => [value, count, sum]);
  expect(await totals({})).toEqual([
    ["2026-12-14", 1, null],
    ["2026-12-20", 1, null],
    ["2027-01-04", 1, null],
  ]);
  expect(await totals({ interval: "week", sum: "Amount", aggregate: "avg" })).toEqual([
    ["2026-12-14", 2, 20],
    ["2027-01-04", 1, null],
  ]);
  expect(await totals({ interval: "month", sum: "Amount", aggregate: "max" })).toEqual([
    ["2026-12-01", 2, 30],
    ["2027-01-01", 1, null],
  ]);
  expect(await totals({ interval: "quarter", sum: "Amount" })).toEqual([
    ["2026-10-01", 2, 40],
    ["2027-01-01", 1, 0],
  ]);
  expect(await totals({ interval: "year", sum: "Amount", aggregate: "min" })).toEqual([
    ["2026-01-01", 2, 10],
    ["2027-01-01", 1, null],
  ]);
  expect(await totals({ groupBy: "Owner" })).toEqual([["summary-periods-user", 3, null]]);
  await expect(run({ groupBy: "Next_Step" })).rejects.toMatchObject({ code: "validation" });
  await expect(run({ interval: "decade" as never })).rejects.toMatchObject({ code: "validation" });
});

it("puts a date-time in the day it falls on in the reader's zone", async () => {
  const { summaryGroupKey } = await import("../summary-groups");
  const field = { dataType: "datetime" } as const;
  expect(summaryGroupKey(field, "2026-12-31T21:30:00Z", "year", "Europe/Istanbul")).toBe(
    "2027-01-01",
  );
  expect(summaryGroupKey(field, "2026-12-31T21:30:00Z", "day", "UTC")).toBe("2026-12-31");
});

it("rounds currency sums to two decimals", async () => {
  const service = createFixtureRecordService({
    orgId: randomUUID(),
    orgSlug: "summary-round",
    orgName: "Summary round",
    userId: "summary-round-user",
    role: "admin",
  });
  const marker = "Summary fraction rounding";
  await service.create("Deals", {
    Deal_Name: "Fraction A",
    Next_Step: marker,
    Account_Name: { module: "Accounts", id: "500000000000000000" },
    Closing_Date: "2026-12-15",
    Stage: "Qualification",
    Amount: 0.1,
  });
  await service.create("Deals", {
    Deal_Name: "Fraction B",
    Next_Step: marker,
    Account_Name: { module: "Accounts", id: "500000000000000000" },
    Closing_Date: "2026-12-15",
    Stage: "Qualification",
    Amount: 0.2,
  });
  const groups = await service.summarize("Deals", {
    viewId: "all-deals",
    groupBy: "Stage",
    sum: "Amount",
    filters: { field: "Next_Step", comparator: "equal", value: marker },
  });
  const qualification = groups.find((group) => group.value === "Qualification");
  expect(qualification?.sum).toBe(0.3);
});
