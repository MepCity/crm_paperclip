import { beforeEach, expect, test } from "vitest";
import { NO_LIST_FILTER, readListFilter, writeListFilter } from "./list-filter-state";

const company = (value: string) => ({
  ...NO_LIST_FILTER,
  filters: [{ itemId: "Company", operatorId: "contains" as const, value }],
});

beforeEach(() => sessionStorage.clear());

test("returns what was stored, only for the same organization, module and view", () => {
  const key = writeListFilter("org", "Leads", "all", company("Acme"));
  expect(readListFilter("org", "Leads", "all", key)).toEqual(company("Acme"));
  for (const [org, module, view] of [
    ["other", "Leads", "all"],
    ["org", "Contacts", "all"],
    ["org", "Leads", "mine"],
  ] as const)
    expect(readListFilter(org, module, view, key)).toEqual(NO_LIST_FILTER);
});

test("reuses the key of an equal filter and stores nothing for an empty one", () => {
  const key = writeListFilter("org", "Leads", "all", company("Acme"));
  expect(writeListFilter("org", "Leads", "all", company("Beta"))).not.toBe(key);
  expect(writeListFilter("org", "Leads", "all", company("Acme"))).toBe(key);
  expect(writeListFilter("org", "Leads", "all", NO_LIST_FILTER)).toBeNull();
  expect(writeListFilter("org", "Leads", "all", { ...NO_LIST_FILTER, letter: "Ç" })).toBeTruthy();
});

test("unknown keys and damaged storage show the unfiltered list", () => {
  expect(readListFilter("org", "Leads", "all", "nope")).toEqual(NO_LIST_FILTER);
  sessionStorage.setItem("mep:list-filter:org:Leads", "{broken");
  expect(readListFilter("org", "Leads", "all", "nope")).toEqual(NO_LIST_FILTER);
});

test("keeps only the latest filters of a module", () => {
  const first = writeListFilter("org", "Leads", "all", company("0"));
  let last: string | null = null;
  for (let index = 1; index <= 30; index++)
    last = writeListFilter("org", "Leads", "all", company(String(index)));
  expect(readListFilter("org", "Leads", "all", first)).toEqual(NO_LIST_FILTER);
  expect(readListFilter("org", "Leads", "all", last)).toEqual(company("30"));
});
