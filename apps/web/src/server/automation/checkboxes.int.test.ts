import type { OrgContext } from "@crm/core";
import { addTestFields, fieldBase } from "@crm/core/customization/test-fields";
import { createTestOrganization } from "@crm/core/testing";
import { beforeAll, expect, it } from "vitest";
import { POST } from "@/app/crm/v2.2/[module]/route";
import { getAutomation, getAutomationRules } from "@/lib/automation";
import { getRecordService } from "@/lib/records";
import { loadedStore } from "../../../../../packages/core/src/records/fixture/open-store";

const FIELD = "Agreed";
const unticked = { field: FIELD, comparator: "equal", value: false } as const;
const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
let org: Awaited<ReturnType<typeof createTestOrganization>>;
let ctx: OrgContext;

/** Records from before a checkbox was never empty, as they lie in the store. */
async function old(name: string) {
  const { id } = await getRecordService(ctx).create("Leads", { Last_Name: name, Company: "Old" });
  const stored = loadedStore(ctx.orgId)?.modules.get("Leads")?.records.get(id);
  if (!stored) throw new Error("The record is not stored.");
  Object.assign(stored.fields, { [FIELD]: null });
  return id;
}
const create = async (module: string, record: object) => {
  const headers = new Headers(org.admin.headers);
  headers.set("Origin", origin);
  headers.set("X-CRM-ORG", org.org.slug);
  headers.set("Content-Type", "application/json");
  const response = await POST(
    new Request(new URL(`/crm/v2.2/${module}`, origin), {
      ...{ method: "POST", headers },
      body: JSON.stringify({ data: [record] }),
    }),
    { params: Promise.resolve({ module }) } as never,
  );
  return { status: response.status, body: await response.json() };
};
const ruleOf = (name: string, trigger: object, mark: string) =>
  getAutomationRules().saveWorkflow(ctx, {
    ...{ module: "Leads", name, description: "", active: true },
    trigger: trigger as never,
    branches: [
      {
        criteria: { rows: [unticked], pattern: "1" },
        actions: [{ kind: "field_update", field: "Description", value: mark }],
        scheduled: [],
      },
    ],
  });

beforeAll(async () => {
  org = await createTestOrganization();
  ctx = org.ctx;
  await addTestFields(ctx, "Leads", [
    { ...fieldBase, apiName: FIELD, label: FIELD, dataType: "boolean" },
  ]);
}, 120_000);

it("creates over the interface with an unticked box, and finds it", async () => {
  const id = await old("Interface");
  const made = await create("Leads", { Last_Name: "Made", Company: "New" });
  expect(made.body.data[0].code).toBe("SUCCESS");
  const { records } = await getRecordService(ctx).list("Leads", {
    ...{ viewId: "all-leads", page: 1, perPage: 100, filters: unticked },
  });
  const boxes = new Map(records.map((one) => [one.id, one.fields[FIELD]]));
  for (const one of [id, made.body.data[0].details.id]) expect(boxes.get(one)).toBe(false);
});

it("refuses a file attachment without its content", async () => {
  const parent = await old("Parent");
  const file = { File_Name: "a.pdf", Size: "10", Parent_Id: { module: "Leads", id: parent } };
  const refused = await create("Attachments", file);
  expect(JSON.stringify(refused.body)).not.toContain("SUCCESS");
  expect(refused.status).toBeGreaterThanOrEqual(400);
  expect(loadedStore(ctx.orgId)?.modules.get("Attachments")?.records.size).toBe(0);
});

it("writes nothing when a rule or a function clears an unticked box", async () => {
  const id = await old("Cleared");
  const records = getRecordService(ctx);
  const clear = { kind: "field_update", field: FIELD, value: null } as const;
  const rule = (name: string, actions: object[]) =>
    getAutomationRules().saveWorkflow(ctx, {
      ...{ module: "Leads", name, description: "", active: true },
      trigger: { kind: "record", on: "edit", repeat: true } as never,
      branches: [
        {
          criteria: {
            rows: [{ field: "Last_Name", comparator: "equal", value: "Cleared" }],
            pattern: "1",
          },
          actions: actions as never,
          scheduled: [],
        },
      ],
    });
  const alone = await rule("Alone", [clear]);
  // Several updates at the start of a rule are written as one.
  const together = await rule("Together", [clear, { ...clear, field: "Email_Opt_Out" }]);
  const { Modified_Time } = (await records.update("Leads", id, { City: "Bursa" })).fields;
  await getAutomation().idle();
  for (const { id: ruleId } of [alone, together])
    expect(await getAutomationRules().runs(ctx, ruleId)).toHaveLength(1);
  expect((await getAutomationRules().runs(ctx, alone.id))[0]).toMatchObject({
    actions: [{ state: "done", reason: "already_set" }],
  });
  // Nobody who read the record before the rules ran finds it changed.
  expect((await records.get("Leads", id)).fields.Modified_Time).toBe(Modified_Time);
});

it("starts no rule by itself, and a rule about unticked with the next edit", async () => {
  const id = await old("Rule");
  const records = getRecordService(ctx);
  const edited = await ruleOf("Edited", { kind: "record", on: "edit", repeat: true }, "kural");
  const trigger = {
    kind: "field",
    match: "any",
    fields: [{ field: FIELD, to: false }],
    repeat: true,
  };
  const turned = await ruleOf("Turned", trigger, "olmaz");
  await getAutomation().recover(ctx.orgId);
  await getAutomation().idle();
  expect(await getAutomationRules().runs(ctx, edited.id)).toHaveLength(0);
  await records.update("Leads", id, { City: "İzmir" });
  await getAutomation().idle();
  expect((await records.get("Leads", id)).fields).toMatchObject({
    ...{ Description: "kural", [FIELD]: false },
  });
  expect(await getAutomationRules().runs(ctx, edited.id)).toHaveLength(1);
  expect(await getAutomationRules().runs(ctx, turned.id)).toHaveLength(0);
});
