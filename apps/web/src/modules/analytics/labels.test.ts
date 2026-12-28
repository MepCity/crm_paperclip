import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization } from "@crm/core/format";
import type { FieldDefinition } from "@crm/core/records";
import { expect, it } from "vitest";
import { translator } from "@/i18n/catalogs";
import { createMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { changeOf } from "./comparator-view";
import { dashboardRows } from "./export";
import { base } from "./fixtures";
import { isEmptyResult, measureSlots, shortNumber } from "./labels";
import { readRecordsRequest, recordsPath } from "./paths";

const dotted = formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT);

it("shortens a number only when it holds at least one unit", () => {
  const short = (value: number, unit: "K" | "M" | "B" | "L" | "C", decimals: number) =>
    shortNumber(value, { unit, decimals, measures: [0] }, dotted);
  expect(short(135_532_000, "M", 2)).toBe("135,53 M");
  expect(short(1555, "K", 1)).toBe("1,6 K");
  expect(short(-2_500_000, "M", 1)).toBe("-2,5 M");
  expect(short(250_000, "L", 0)).toBe("3 L");
  expect(short(999, "K", 1)).toBeNull();
  expect(short(0, "K", 1)).toBeNull();
});

it("gives every measure of a component a place", () => {
  const count = { function: "count" } as const;
  const metric = { measure: count, criteria: null };
  const slots = (patch: object) => measureSlots({ ...base, ...patch }).map(({ slot }) => slot);
  expect(slots({})).toEqual([0]);
  expect(slots({ type: "zone", second: count, size: count })).toEqual([0, 1, 2]);
  expect(slots({ type: "cohort", metrics: [metric, metric] })).toEqual([0, 2, 3]);
  expect(slots({ type: "comparator", rows: [base, base] })).toEqual([0, 1]);
});

it("compares with a base only when there is one", () => {
  expect([changeOf(15, 10), changeOf(5, 10), changeOf(5, -10)]).toEqual([50, -50, 150]);
  expect([changeOf(5, 0), changeOf(5, null), changeOf(null, 5)]).toEqual([null, null, null]);
});

it("keeps the filter of a viewer in the address of the records", () => {
  const request = {
    component: "c",
    group: "Partner",
    filter: {
      criteria: { field: "Lead_Source", comparator: "equal", value: "Partner" },
      period: "last_365_days",
    },
  } as const;
  const url = new URL(recordsPath("org", "d", request), "http://test");
  expect(readRecordsRequest(Object.fromEntries(url.searchParams))).toEqual(request);
  expect(readRecordsRequest({ component: "c", filter: "{" })).toEqual({ component: "c" });
});

it("says 0 for a number without a comparison, and nothing for one without either number", () => {
  const range = { from: "2026-12-01", to: "2026-12-31" };
  const empty = (type: "kpi" | "target" | "column", previous: number | null) =>
    isEmptyResult({ ...base, type }, {
      ...{ id: "c", state: "ready", module: "Events", measure: { function: "count", field: null } },
      ...{ grouping: null, points: [], count: 0, amount: 0, rest: null, range: null },
      ...{ currency: null, ownerNames: {} },
      previous: previous === null ? null : { range, count: previous, amount: previous },
    } as Parameters<typeof isEmptyResult>[1]);
  expect([empty("kpi", null), empty("kpi", 0), empty("kpi", 3)]).toEqual([false, true, false]);
  expect([empty("target", null), empty("column", null)]).toEqual([true, true]);
});

it("keeps decimal formula groups ungrouped in dashboard exports", () => {
  const field: FieldDefinition = {
    apiName: "Calculated_Value",
    label: "Calculated Value",
    dataType: "double",
    required: false,
    readOnly: true,
    unique: false,
    massUpdate: false,
    views: { view: true, create: false, edit: false, quickCreate: false },
    formula: { expression: "81250", blank: "zero" },
  };
  const t = translator("en");
  const rows = dashboardRows(
    [base],
    [
      {
        id: base.id,
        state: "ready",
        module: "Contacts",
        measure: { function: "count", field: null },
        grouping: { field, unit: null },
        points: [{ key: "81250", value: 81250, amount: 1, count: 1 }],
        count: 1,
        amount: 1,
        rest: null,
        previous: null,
        range: null,
        currency: null,
        ownerNames: {},
      },
    ],
    t,
    createMetadataDisplayAdapter(t, "en"),
    { locale: "en-US", timeZone: "UTC" },
  );
  expect(rows[1]?.cells.slice(3, 5)).toEqual(["81250", 1]);
});
