import { expect, it } from "vitest";
import type { FiscalYearInput } from "../format";
import { addTestMember, createTestOrganization } from "../testing";
import { getFiscalYear, saveFiscalYear } from "./fiscal-year";
import { organizationSystemContext, requireOrgContext, setOrganizationTimeZone } from "./index";

const NOW = new Date("2026-06-15T09:00:00Z");
const CUSTOM: FiscalYearInput = {
  kind: "custom",
  format: "4-4-5",
  startMonth: 7,
  startDay: 1,
  yearName: "end",
  periodNumbers: "year",
  surplusWeeks: [],
};

it("is the calendar year until an administrator chooses one, for that organization only", async () => {
  const { ctx } = await createTestOrganization();
  const { ctx: other } = await createTestOrganization();
  expect(await getFiscalYear(ctx.orgId)).toEqual({
    settings: { kind: "standard", startMonth: 1, yearName: "start" },
    updatedBy: null,
    updatedAt: null,
  });
  const saved = await saveFiscalYear(
    ctx,
    { kind: "standard", startMonth: 4, yearName: "end" },
    NOW,
  );
  expect(saved).toEqual({
    settings: { kind: "standard", startMonth: 4, yearName: "end" },
    updatedBy: ctx.userId,
    updatedAt: NOW.toISOString(),
  });
  expect(await getFiscalYear(ctx.orgId)).toEqual(saved);
  await setOrganizationTimeZone(ctx, { timeZone: "Pacific/Auckland" });
  expect(await organizationSystemContext(ctx.orgId, ctx.userId)).toMatchObject({
    ...{ userId: ctx.userId, fiscalYear: saved.settings },
    ...{ timeZone: "Pacific/Auckland", orgTimeZone: "Pacific/Auckland" },
  });
  expect((await getFiscalYear(other.orgId)).updatedAt).toBeNull();
});

it("begins a custom calendar on the last start date and keeps the weeks of the past", async () => {
  const { ctx } = await createTestOrganization();
  const first = await saveFiscalYear(ctx, CUSTOM, NOW);
  expect(first.settings).toMatchObject({ anchorYear: 2025 });
  const week = (year: number, period: number) => ({
    ...CUSTOM,
    surplusWeeks: [{ year, period }],
  });
  // 1 July 2025 plus 52 weeks: the last period of the first year runs until 29 June 2026.
  for (const refused of [week(2025, 3), week(2024, 1), week(2036, 1), week(2025, 13)])
    await expect(saveFiscalYear(ctx, refused, NOW)).rejects.toMatchObject({
      fieldErrors: { surplusWeeks: [expect.anything()] },
    });
  await saveFiscalYear(ctx, week(2025, 12), NOW);
  const later = new Date("2027-06-15T09:00:00Z");
  await expect(saveFiscalYear(ctx, CUSTOM, later)).rejects.toMatchObject({
    fieldErrors: { surplusWeeks: [expect.anything()] },
  });
  const renamed = await saveFiscalYear(ctx, { ...week(2025, 12), yearName: "start" }, later);
  expect(renamed.settings).toMatchObject({ anchorYear: 2025, yearName: "start" });
});

it("refuses impossible dates and members without the administration right", async () => {
  const { ctx: admin, org } = await createTestOrganization();
  await expect(
    saveFiscalYear(admin, { ...CUSTOM, startMonth: 2, startDay: 29 } as FiscalYearInput, NOW),
  ).rejects.toMatchObject({ code: "validation" });
  const member = await addTestMember(admin, "member");
  const ctx = await requireOrgContext(member.headers, org.slug);
  await expect(saveFiscalYear(ctx, CUSTOM, NOW)).rejects.toMatchObject({
    code: "permission_denied",
  });
});
