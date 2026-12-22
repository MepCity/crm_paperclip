import type { OrgContext } from "@crm/core";
import type { WorkflowRuleInput } from "@crm/core/automation";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { createRenderToken, createWebformService, submitWebform } from "@crm/core/webforms";
import { describe, expect, it } from "vitest";
import { operationRoute } from "@/lib/api/operation-route";
import { getTransferService } from "@/lib/api/transfer-route";
import { operations } from "@/lib/api/wire/operations";
import { getAutomation, getAutomationRules, webformAutomation } from "./automation";
import { getRecordService } from "./records";
import { getSubmissionReview } from "./webforms";

const appOrigin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;

/** Two managers take turns; every new lead gets a description from a workflow rule. */
async function setup() {
  const { ctx, admin } = await createTestOrganization();
  const people = [
    (await addAccessTestMember(ctx, { role: "Manager" })).user.id,
    (await addAccessTestMember(ctx, { role: "Manager" })).user.id,
  ];
  const workflow = async (values: Partial<WorkflowRuleInput> = {}) =>
    getAutomationRules().saveWorkflow(ctx, {
      module: "Leads",
      name: "Mark",
      description: "",
      active: true,
      trigger: { kind: "record", on: "create", repeat: true },
      branches: [
        {
          criteria: null,
          actions: [{ kind: "field_update", field: "Description", value: "by rule" }],
          scheduled: [],
        },
      ],
      ...values,
    });
  const assignment = await getAutomationRules().saveAssignment(ctx, {
    module: "Leads",
    name: "Share",
    description: "",
    active: true,
    entries: [
      { id: "all", criteria: null, recipients: people.map((id) => ({ kind: "user", id })) },
    ],
    defaultOwnerId: null,
  });
  return { ctx, admin, people, workflow, assignment };
}

const leadsNamed = async (ctx: OrgContext, start: string) => {
  const records = getRecordService(ctx);
  const [view] = (await records.listViews("Leads")).filter(({ name }) => name === "All Leads");
  const page = await records.list("Leads", {
    viewId: view?.id ?? "",
    page: 1,
    perPage: 50,
    filters: { field: "Last_Name", comparator: "starts_with", value: start },
  });
  return page.records;
};

describe("automation on every way in", () => {
  it("shares imported records out and runs their rules once each", async () => {
    const { ctx, people, workflow, assignment } = await setup();
    const rule = await workflow();
    const transfer = getTransferService();
    const upload = await transfer.previewImport(ctx, "Leads", {
      name: "leads.csv",
      charset: "UTF-8",
      // The third row has no last name: it is refused and must not use up a turn.
      bytes: new TextEncoder().encode(
        "Last Name,Company\nImp1,Mep\nImp2,Mep\n,Mep\nImp3,Mep\nImp4,Mep\n",
      ),
    });
    expect(upload.assignmentRules).toMatchObject([{ id: assignment.id, name: "Share" }]);
    await transfer.runImport(ctx, "Leads", upload.uploadId, {
      mode: "add",
      ignoreEmptyOnUpdate: false,
      mapping: [
        { column: 0, field: "Last_Name" },
        { column: 1, field: "Company" },
      ],
      defaults: [],
      assignmentRuleId: assignment.id,
    });
    await getAutomation().idle();
    const leads = await leadsNamed(ctx, "Imp");
    expect(leads).toHaveLength(4);
    for (const person of people)
      expect(leads.filter(({ fields }) => fields.Owner === person)).toHaveLength(2);
    expect(leads.every(({ fields }) => fields.Description === "by rule")).toBe(true);
    expect(await getAutomationRules().runs(ctx, rule.id)).toHaveLength(4);
  });

  it("gives an API record the owner of its assignment rule", async () => {
    const { ctx, admin, people, workflow, assignment } = await setup();
    await workflow();
    const create = async (body: object) => {
      const response = await operationRoute(operations.create)(
        new Request(`${appOrigin}/crm/v2.2/Leads`, {
          method: "POST",
          headers: {
            cookie: admin.headers.get("cookie") ?? "",
            origin: appOrigin,
            "X-CRM-ORG": ctx.orgSlug,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ module: "Leads" }) },
      );
      expect(response.status, await response.clone().text()).toBe(200);
      const { data } = (await response.json()) as { data: { details: { id: string } }[] };
      return (await getRecordService(ctx).get("Leads", data[0]?.details.id ?? "")).fields;
    };
    const lead = { Last_Name: "Api", Company: "Mep" };
    const owners = [
      (await create({ data: [lead], lar_id: assignment.id })).Owner,
      (await create({ data: [lead], lar_id: assignment.id })).Owner,
    ];
    expect(owners.sort()).toEqual([...people].sort());
    expect(await create({ data: [lead] })).toMatchObject({
      Owner: ctx.userId,
      Description: "by rule",
    });
  });

  // research/specs/automation-rules.md, from the reference's help articles D2 and D3.
  it('leaves hand-made records alone: "Rules apply to imported, webform and API records rather than ordinary manual creation"', async () => {
    const { ctx, workflow } = await setup();
    await workflow();
    const { fields } = await getRecordService(ctx).create("Leads", {
      Last_Name: "Manual",
      Company: "Mep",
      Owner: ctx.userId,
    });
    expect(fields.Owner).toBe(ctx.userId);
  });

  it.each([
    { how: "accepts at once", approval: "none" },
    { how: "waits for a member", approval: "all" },
  ] as const)("assigns and works on what a public web form $how", async ({ approval }) => {
    const { ctx, people, workflow, assignment } = await setup();
    const rule = await workflow();
    const forms = createWebformService();
    const form = await forms.createForm(ctx, { name: "Contact", module: "Leads" });
    const draft = form.draftVersion;
    if (!draft) throw new Error("A new form has a draft.");
    await forms.updateDraft(ctx, form.id, {
      fields: ["Last_Name", "Company"].map((name) => ({
        fieldApiName: name,
        label: name,
        required: true,
        hidden: false,
      })),
      settings: {
        ...draft.settings,
        ownerKind: "assignment_rule",
        ownerRef: assignment.id,
        approval,
      },
    });
    const published = await forms.publish(ctx, form.id);
    const { publicKey } = await forms.regeneratePublicKey(ctx, form.id);
    const result = await submitWebform({
      publicKey,
      data: {
        _token: createRenderToken({
          orgId: ctx.orgId,
          formId: form.id,
          versionId: published.publishedVersion?.id ?? "",
          issuedAt: Date.now() - 5000,
        }),
        Last_Name: "Web",
        Company: "Mep",
      },
      origin: appOrigin,
      isHostedRoute: true,
      appOrigin,
      ip: "10.0.0.9",
      automation: webformAutomation,
    });
    let { recordId } = result;
    if (approval === "all") {
      expect(result.outcome).toBe("pending_approval");
      expect(await getAutomationRules().runs(ctx, rule.id)).toEqual([]);
      const [waiting] = (await getSubmissionReview().list(ctx, { formId: form.id })).submissions;
      const decided = await getSubmissionReview().decide(ctx, waiting?.id ?? "", {
        action: "approve",
      });
      recordId = decided.recordId ?? undefined;
    }
    expect(recordId).toBeTruthy();
    const { fields } = await getRecordService(ctx).get("Leads", recordId ?? "");
    expect(people).toContain(fields.Owner);
    expect(fields.Description).toBe("by rule");
    expect(await getAutomationRules().runs(ctx, rule.id)).toHaveLength(1);
  });

  it("starts the rules of records made by a conversion", async () => {
    const { ctx, workflow } = await setup();
    const rule = await workflow({ module: "Contacts" });
    const records = getRecordService(ctx);
    const lead = await records.create("Leads", {
      Last_Name: "Convert",
      Company: "Mep",
      Owner: ctx.userId,
    });
    await records.convertLead(lead.id, { contact: { create: { Last_Name: "Convert" } } });
    expect(await getAutomationRules().runs(ctx, rule.id)).toMatchObject([
      { trigger: "create", status: "done", recordLabel: expect.stringContaining("Convert") },
    ]);
  });
});
