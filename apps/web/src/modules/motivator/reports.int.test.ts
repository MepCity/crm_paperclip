import type { OrgContext } from "@crm/core";
import type { ReportInput } from "@crm/core/definitions";
import { createMotivatorService } from "@crm/core/motivator";
import type { KpiInput } from "@crm/core/motivator/model";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { expect, it } from "vitest";
import { getRecordService } from "@/lib/records";
import { executeReport } from "@/modules/reports/record-port";

const criteria = { field: "Stage", comparator: "equal", value: "Closed Won" } as const;
const kpi: KpiInput = {
  name: "Won",
  module: "Deals",
  timeField: "Closing_Date",
  recipient: "Owner",
  criteria,
  points: { kind: "field", field: "Amount" },
};
const report: ReportInput = {
  name: "Won",
  description: "",
  module: "Deals",
  columns: ["Deal_Name"],
  criteria,
  grouping: [
    { field: "Closing_Date", unit: "month", direction: "asc" },
    { field: "Owner", direction: "asc" },
  ],
  aggregates: [{ field: "Amount", function: "sum" }],
  sort: null,
  folder: "",
};

it("comes to the same sums as a report on the same records, for each viewer", async () => {
  const { ctx: admin } = await createTestOrganization();
  const member = (await addAccessTestMember(admin, { profile: "standard" })).ctx;
  const records = getRecordService(admin);
  const account = await records.create("Accounts", { Account_Name: "Firm" });
  for (let n = 0; n < 24; n++)
    await records.create("Deals", {
      Deal_Name: `Deal ${n}`,
      Account_Name: { module: "Accounts", id: account.id },
      Owner: n % 3 ? admin.userId : member.userId,
      Stage: n % 5 ? "Closed Won" : "Qualification",
      Closing_Date: `2026-0${1 + (n % 4)}-1${n % 10}`,
      Amount: n % 7 ? (n * 1010 + 7) / 100 : null,
    });
  const service = createMotivatorService({ now: () => new Date("2026-04-20T09:00:00Z") });
  await service.setEnabled(admin, true);
  const id = await service.saveKpi(admin, null, kpi);
  const april = async (ctx: OrgContext) => {
    const { groups } = await executeReport(getRecordService(ctx), report, {
      timeZone: "Europe/Istanbul",
    });
    const month = groups.find((group) => group.key === "2026-04-01");
    return Object.fromEntries(
      (month?.groups ?? []).map((group) => [group.key, group.aggregates[0]]),
    );
  };
  const view = await service.kpiView(admin, id, "month");
  const seen = await april(admin);
  expect(Object.keys(seen)).toHaveLength(2);
  expect(Object.fromEntries(view.users.map((user) => [user.id, user.points]))).toEqual(seen);

  await service.saveTarget(admin, null, {
    name: "April",
    kpiId: id,
    unit: "month",
    badge: "star",
    entries: [admin, member].map((ctx) => ({ node: `user:${ctx.userId}`, amount: 1 })),
  });
  // The member's report has only their own deals, and so has their page.
  const own = (await service.home(member)).targets[0]?.rows ?? [];
  expect(Object.fromEntries(own.map((row) => [row.node.slice(5), row.achieved]))).toEqual(
    await april(member),
  );
  expect(own).toHaveLength(1);
});
