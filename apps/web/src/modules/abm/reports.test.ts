import type { OrgContext } from "@crm/core";
import { STANDARD_POINTS } from "@crm/core/records/abm";
import { AbmService } from "@crm/core/records/abm-service";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { expect, it } from "vitest";
import { executeReport } from "@/modules/reports/record-port";

it("reports group and filter accounts by their labels and segments", async () => {
  const ctx: OrgContext = {
    ...{ orgId: "abm-reports", orgSlug: "abm-reports", orgName: "Reports" },
    ...{ userId: "user-1", role: "admin" },
  };
  const service = new AbmService(ctx, { mails: async () => [] });
  await service.save(
    {
      mapping: {
        accounts: { module: "Accounts", industry: null, location: null },
        contacts: null,
        deals: {
          ...{ module: "Deals", link: "Account_Name" },
          ...{ date: "Closing_Date", amount: "Amount" },
        },
        products: null,
      },
      entry: { mode: "all", criteria: null },
      rfm: null,
      firmographics: null,
      engagement: {
        days: 90,
        points: { ...STANDARD_POINTS },
        labels: [80, 60, 40, 20, 0].map((from) => ({ id: `${from}`, name: `From ${from}`, from })),
      },
    },
    null,
  );
  await expect.poll(async () => (await service.settings())?.run?.finishedAt).toBeTruthy();
  await service.saveSegment({
    ...{ name: "Everybody", description: "" },
    labels: { rfm: [], firmographics: [], engagement: ["80", "60", "40", "20", "0"] },
  });
  const records = createFixtureRecordService(ctx, { system: true });
  const total = await records.count("Accounts", { viewId: "all-accounts" });
  expect(total).toBeGreaterThan(0);
  const report = await executeReport(records, {
    ...{ name: "Report", description: "", folder: "", module: "Accounts" },
    columns: ["Account_Name", "ABM_Segments__s"],
    criteria: { field: "ABM_Segments__s", comparator: "contains", value: "Everybody" },
    grouping: [{ field: "ABM_Engagement__s", direction: "asc" }],
    ...{ aggregates: [], sort: null },
  });
  expect(report.rowCount).toBe(total);
  expect(report.groups.map(({ key }) => key).every((key) => /^From \d+$/.test(String(key)))).toBe(
    true,
  );
});
