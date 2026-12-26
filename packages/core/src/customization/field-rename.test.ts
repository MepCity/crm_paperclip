// biome-ignore-all lint/suspicious/noTemplateCurlyInString: formula field tokens are source text
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import type { Criteria, RecordInput } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { recordFieldChanges } from "../records/fixture/field-changes";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import type { OrgContext } from "../tenancy/types";
import type { CustomizationCommand } from "./commands";
import { CustomizationService } from "./service";
import { addTestFields, everyField, fieldBase, retireTestField } from "./test-fields";

const measure = { ...fieldBase, apiName: "Measure", label: "Measure", dataType: "double" } as const;

function setup() {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgName: "Example",
    orgSlug: "example",
    userId: "owner",
    role: "admin",
  };
  const records = createFixtureRecordService(ctx);
  const port = fixtureCustomizationPort();
  const run = async (module: string, command: CustomizationCommand, actor = ctx) => {
    const { revision: expectedRevision } = await records.getModuleProjection(module);
    return new CustomizationService(actor, port, true).execute(
      module,
      { expectedRevision, command },
      [command.type],
    );
  };
  const fieldId = async (module: string, apiName: string) => {
    const { fields } = await records.getModuleProjection(module);
    const field = fields.find((other) => other.apiName === apiName);
    if (!field) throw new Error("Missing test field");
    return field.id;
  };
  return { ctx, records, port, run, fieldId };
}

it("renames a field in records, the recycle bin, history, views, formulas, layouts and rules", async () => {
  const { ctx, records, port, run, fieldId } = setup();
  await addTestFields(ctx, "Deals", [
    measure,
    {
      ...fieldBase,
      apiName: "Doubled",
      label: "Doubled",
      dataType: "double",
      readOnly: true,
      massUpdate: false,
      formula: { expression: "${ Deals.Measure } + ${Measure}", blank: "empty" },
    },
    {
      ...fieldBase,
      apiName: "Literal",
      label: "Literal",
      dataType: "text",
      readOnly: true,
      massUpdate: false,
      formula: { expression: "'${Measure}'", blank: "empty" },
    },
  ]);
  await addTestFields(ctx, "Accounts", [
    {
      ...fieldBase,
      apiName: "Total",
      label: "Total",
      dataType: "double",
      readOnly: true,
      massUpdate: false,
      rollup: {
        module: "Deals",
        field: "Account_Name",
        function: "sum",
        aggregate: "Measure",
        criteria: { field: "Measure", comparator: "greater_than", value: 0 },
      },
    },
  ]);
  const account = await records.create("Accounts", { Account_Name: "Example" });
  const deal: RecordInput = {
    Deal_Name: "Example",
    Stage: "Qualification",
    Closing_Date: "2026-12-30",
    Account_Name: { module: "Accounts", id: account.id },
    Measure: 8,
  };
  const first = await records.create("Deals", deal);
  await records.update("Deals", first.id, { Measure: 9 });
  const second = await records.create("Deals", { ...deal, Measure: 12 });
  await records.delete("Deals", [second.id]);
  const criteria: Criteria = { field: "Measure", comparator: "greater_than", value: 5 };
  const view = await records.createView("Deals", {
    name: "Measured",
    criteria,
    columns: ["Deal_Name", "Measure"],
    sort: { field: "Measure", order: "desc" },
    sharing: { access: "only_me", userIds: [], roleIds: [] },
  });
  const id = await fieldId("Deals", "Measure");
  await run("Deals", {
    type: "validationRule.save",
    rule: {
      field: id,
      criteria: { field: id, comparator: "less_than", value: 0 },
      active: true,
      executesOn: "create_edit",
      message: "Enter a positive number.",
    },
  });
  const accountsBefore = (await records.getModuleProjection("Accounts")).revision;

  await run("Deals", { type: "field.rename", fieldId: id, apiName: "Measured_Value" });
  const projection = await records.getModuleProjection("Deals");
  expect(projection.fields.find((field) => field.id === id)?.apiName).toBe("Measured_Value");
  expect(projection.layout.flatMap(({ fields }) => fields)).toContain("Measured_Value");
  expect(projection.layout.flatMap(({ fields }) => fields)).not.toContain("Measure");
  expect(projection.validationRules?.[0]).toMatchObject({
    field: "Measured_Value",
    criteria: { field: "Measured_Value" },
  });
  expect(await records.getView("Deals", view.id)).toMatchObject({
    columns: ["Deal_Name", "Measured_Value"],
    criteria: { ...criteria, field: "Measured_Value" },
    sort: { field: "Measured_Value", order: "desc" },
  });
  const list = await records.list("Deals", { viewId: view.id, page: 1, perPage: 10 });
  expect(list.records.map(({ id }) => id)).toEqual([first.id]);
  const { fields } = await records.get("Deals", first.id);
  expect(fields).toMatchObject({ Measured_Value: 9, Doubled: 18, Literal: "${Measure}" });
  expect(fields).not.toHaveProperty("Measure");
  expect((await records.get("Accounts", account.id)).fields.Total).toBe(9);
  expect((await records.getModuleProjection("Accounts")).revision).not.toBe(accountsBefore);
  await expect(records.update("Deals", first.id, { Measured_Value: -1 })).rejects.toMatchObject({
    fieldErrors: { Measured_Value: ["Enter a positive number."] },
  });
  const history = await recordFieldChanges(ctx, "Deals", "Measured_Value");
  expect(history.get(first.id)?.changes).toContainEqual(
    expect.objectContaining({ old: 8, new: 9 }),
  );
  const [deleted] = (await records.recycleBin.list({ module: "Deals" })).entries;
  await records.recycleBin.restore([deleted?.id ?? ""]);
  expect((await records.get("Deals", second.id)).fields.Measured_Value).toBe(12);
  expect((await records.get("Accounts", account.id)).fields.Total).toBe(21);
  expect(port.auditEntries(ctx.orgId, "Deals").at(-1)).toMatchObject({
    operation: "field.rename",
    actorId: ctx.userId,
    targetIds: [id],
  });
});

it("keeps auto numbers in sequence and refuses protected, retired, invalid and unauthorized names", async () => {
  const { ctx, records, run, fieldId } = setup();
  const number = everyField.find(({ apiName }) => apiName === "Number");
  if (!number) throw new Error("Missing auto number fixture");
  await addTestFields(ctx, "Leads", [number, measure]);
  await retireTestField(ctx, "Leads", "Measure");
  const id = await fieldId("Leads", "Number");
  const command = (apiName: string) => ({ type: "field.rename", fieldId: id, apiName }) as const;
  for (const [name, key] of [
    ["Measure", "fieldNameTaken"],
    ["Last_Name", "fieldNameTaken"],
    ["id", "fieldNameReserved"],
    ["constructor", "fieldNameReserved"],
    ["9-test", "fieldNameFormat"],
    ["A".repeat(121), "fieldNameLength"],
  ]) {
    await expect(run("Leads", command(name ?? ""))).rejects.toMatchObject({ messageKey: key });
  }
  await expect(
    run("Leads", { ...command("Last"), fieldId: "field:Last_Name" }),
  ).rejects.toMatchObject({
    messageKey: "fieldProtected",
  });
  await expect(
    run("Leads", command("Serial_Number"), { ...ctx, role: "member" }),
  ).rejects.toMatchObject({
    code: "forbidden",
  });
  await expect(
    run("Leads", command("Serial_Number"), { ...ctx, sandboxOf: "production" }),
  ).rejects.toMatchObject({ messageKey: "sandboxOnly" });
  const input = { Last_Name: "Example", Company: "Example" };
  const first = await records.create("Leads", input);
  await run("Leads", command("Serial_Number"));
  const second = await records.create("Leads", input);
  expect((await records.get("Leads", first.id)).fields.Serial_Number).toBe(first.fields.Number);
  expect(second.fields.Serial_Number).toBe("K-8/26");
});
