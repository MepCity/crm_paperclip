import { getAccessSnapshot } from "@crm/core/access";
import { beforeEach, expect, it, vi } from "vitest";
import { outsideRecordFilters } from "./record-filters";

const recordsIn = vi.hoisted(() => vi.fn(async () => new Set(["lead-1"])));
vi.mock("@crm/core/access", async (original) => ({
  ...(await original<typeof import("@crm/core/access")>()),
  getAccessSnapshot: vi.fn(),
}));
vi.mock("@/lib/cadences", () => ({ getCadences: () => ({ recordsIn }) }));

const ctx = {
  orgId: "org",
  orgSlug: "org",
  orgName: "Org",
  userId: "user",
  role: "member" as const,
};
const allow = (view: boolean) =>
  vi
    .mocked(getAccessSnapshot)
    .mockResolvedValue({ permissions: { features: { cadences: { view } } } } as never);

beforeEach(() => recordsIn.mockClear());

it("answers cadence filters only for people who may see cadences", async () => {
  allow(true);
  const filters = outsideRecordFilters(ctx);
  expect(await filters.cadences("Leads", "completed", ["one"])).toEqual(new Set(["lead-1"]));
  expect(recordsIn).toHaveBeenCalledWith(ctx, "Leads", "completed", ["one"]);
  allow(false);
  await expect(filters.cadences("Leads", "completed")).rejects.toMatchObject({
    code: "permission_denied",
  });
  expect(recordsIn).toHaveBeenCalledTimes(1);
});
