import { describe, expect, it } from "vitest";
import { type AdminToolItem, type Criterion, criteriaSchema, matches } from "./unused";

const item: AdminToolItem = {
  id: "1",
  name: "İzmir Teklifi",
  module: "Leads",
  createdBy: "ayse",
  modifiedBy: null,
  createdAt: "2026-05-10T08:00:00.000Z",
  modifiedAt: "2026-05-10T21:30:00.000Z",
  lastUsedAt: null,
  status: "active",
  trigger: null,
  users: 0,
  folder: null,
  blocked: null,
};
const met = (field: Criterion["field"], operator: Criterion["operator"], value = "") =>
  matches(item, [{ field, operator, value }], "Europe/Istanbul");

describe("matches", () => {
  it("compares texts without regard to case, also Turkish letters", () => {
    expect(met("name", "contains", "izmir")).toBe(true);
    expect(met("name", "not_contains", "TEKLİF")).toBe(false);
    expect(met("name", "is", "izmir teklifi")).toBe(true);
  });
  it("reads days in the organization's time zone", () => {
    // 21:30 UTC is already the next day in Istanbul.
    expect(met("modifiedAt", "before", "2026-05-11")).toBe(false);
    expect(met("modifiedAt", "after", "2026-05-10")).toBe(true);
    expect(met("createdAt", "before", "2026-05-11")).toBe(true);
    expect(met("createdAt", "after", "2026-05-10")).toBe(false);
  });
  it("tells never used from used before a day", () => {
    expect(met("lastUsedAt", "never")).toBe(true);
    expect(met("lastUsedAt", "before", "2030-01-01")).toBe(false);
    expect(
      matches(
        { ...item, lastUsedAt: "2026-01-01T00:00:00Z" },
        [{ field: "lastUsedAt", operator: "never", value: "" }],
        "UTC",
      ),
    ).toBe(false);
  });
  it("compares choices and numbers", () => {
    expect(met("createdBy", "is", "ayse")).toBe(true);
    expect(met("createdBy", "is_not", "ayse")).toBe(false);
    expect(met("users", "is", "0")).toBe(true);
    expect(met("users", "at_most", "3")).toBe(true);
  });
  it("asks for all criteria", () => {
    expect(
      matches(
        item,
        [
          { field: "module", operator: "is", value: "Leads" },
          { field: "status", operator: "is", value: "draft" },
        ],
        "UTC",
      ),
    ).toBe(false);
  });
});

it("refuses criteria that do not fit the feature, the field or the value", () => {
  const ok = (tool: Parameters<typeof criteriaSchema>[0], ...rows: unknown[]) =>
    criteriaSchema(tool).safeParse(rows).success;
  expect(ok("roles", { field: "users", operator: "is", value: "0" })).toBe(true);
  expect(ok("roles")).toBe(false);
  expect(ok("roles", { field: "lastUsedAt", operator: "never", value: "" })).toBe(false);
  expect(ok("views", { field: "name", operator: "before", value: "2026-01-01" })).toBe(false);
  expect(ok("views", { field: "createdAt", operator: "before", value: "2026-02-30" })).toBe(false);
  expect(ok("views", { field: "name", operator: "contains", value: " " })).toBe(false);
});
