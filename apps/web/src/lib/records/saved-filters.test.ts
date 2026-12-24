import { expect, it } from "vitest";
import { initialSystemFilterDraft } from "@/components/records/list/system-filter-editor";
import { NO_LIST_FILTER } from "./list-filter-state";
import { withSavedSort } from "./list-search-params";
import { appliedFromSaved, panelQuery, sameSavedValue, savedValueOf } from "./saved-filters";

const zone = "Europe/Istanbul";
it("opens a saved filter with the periods of the day it is opened on", () => {
  const value = savedValueOf({
    ...NO_LIST_FILTER,
    filters: [{ itemId: "City", operatorId: "equal", value: "Ankara" }],
    systemDrafts: { touched: initialSystemFilterDraft("touched") },
    system: { touched: {} } as never,
    letter: "A",
    savedId: "x",
  });
  expect(Object.keys(value)).not.toContain("system");
  expect(Object.keys(value)).not.toContain("letter");
  const open = (day: string) =>
    appliedFromSaved(value, () => "touched", new Date(`${day}T09:00:00Z`), zone);
  expect(open("2026-12-24").filters).toEqual([
    { itemId: "City", operatorId: "equal", value: "Ankara" },
  ]);
  expect(open("2026-12-24").system).toHaveProperty("touched");
  expect(open("2026-12-24").system).not.toEqual(open("2026-12-23").system);
  expect(panelQuery(open("2026-12-24"))).toHaveProperty("filters");
  // The row left the panel: the rest of the filter still works.
  expect(appliedFromSaved(value, () => undefined, new Date(), zone).system).toBeNull();
});

it("compares filters whatever the order of their keys", () => {
  expect(sameSavedValue({ a: 1, b: { c: 2, d: [1, 2] } }, { b: { d: [1, 2], c: 2 }, a: 1 })).toBe(
    true,
  );
  expect(sameSavedValue({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
});

it("shows the kept order only where the address names none", () => {
  const state = { page: 1, perPage: 30 as const, sortBy: null, sortOrder: null };
  expect(withSavedSort(state, "Company:desc")).toMatchObject({
    sortBy: "Company",
    sortOrder: "desc",
  });
  expect(withSavedSort(state, "")).toBe(state);
  const asked = { ...state, sortBy: "City", sortOrder: "asc" as const };
  expect(withSavedSort(asked, "Company:desc")).toBe(asked);
});

it("opens the list without the filter where the stored value makes no sense", () => {
  for (const value of [
    { filters: 5 },
    { filters: [null] },
    { filters: [{ itemId: "City", operatorId: "gone" }], systemDrafts: { touched: null } },
  ]) {
    const open = () => appliedFromSaved(value, () => "touched", new Date(), zone);
    expect(open).not.toThrow();
    expect(open()).toEqual(NO_LIST_FILTER);
  }
});
