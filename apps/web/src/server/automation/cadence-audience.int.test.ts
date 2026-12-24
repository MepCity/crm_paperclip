import { sweepAudienceCustomViews } from "@crm/core/cadences";
import type { RelatedModuleFilter } from "@crm/core/records";
import { createTestOrganization } from "@crm/core/testing";
import { expect, it } from "vitest";
import { getCadences } from "@/lib/cadences";
import { getRecordService } from "@/lib/records";
import { automationRecords } from "./records";

it("enrolls the records of a view that asks about e-mails", async () => {
  const { ctx } = await createTestOrganization();
  const records = getRecordService(ctx);
  const lead = await records.create("Leads", { Last_Name: "Yılmaz", Company: "Kitle AŞ" });
  const cadenceOf = async (name: string, relatedModules: RelatedModuleFilter[]) => {
    const view = await records.createView?.("Leads", {
      name,
      columns: ["Last_Name"],
      criteria: { field: "Company", comparator: "equal", value: "Kitle AŞ" },
      relatedModules,
      sort: null,
      sharing: { access: "only_me", userIds: [], roleIds: [] },
    });
    const cadence = await getCadences().createCadence(ctx, {
      name,
      module: "Leads",
      audience: { kind: "custom_view", viewId: view?.id ?? "", enrollNewMatches: false },
    });
    await getCadences().updateCadenceDraft(ctx, cadence.id, {
      steps: [
        {
          ...{ id: "one", kind: "task" as const, subject: "Call", dueOffsetDays: 0 },
          ...{ delay: { amount: 1, unit: "days" as const }, priority: "Normal" as const },
        },
      ],
    });
    await getCadences().publishCadence(ctx, cadence.id);
    await getCadences().activateCadence(ctx, cadence.id);
    return cadence.id;
  };
  await cadenceOf("Mailed", [{ module: "Emails", presence: "with", criteria: [] }]);
  const waiting = await cadenceOf("Not mailed", [
    { module: "Emails", presence: "without", criteria: [] },
  ]);
  await sweepAudienceCustomViews(ctx, {
    recordService: automationRecords(ctx, { name: "Cadence", step: "cadence:audience" }),
  } as Parameters<typeof sweepAudienceCustomViews>[1]);
  const enrolled = await getCadences().listEnrollments(ctx, { recordId: lead.id } as never);
  expect(enrolled.map(({ cadenceId }) => cadenceId)).toEqual([waiting]);
});
