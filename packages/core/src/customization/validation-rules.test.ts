import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { type AccessData, buildAccessSnapshot, standardPermissions } from "../access";
import type { RecordInput } from "../records";
import { createFixtureRecordService, type FixtureRecordServiceOptions } from "../records/fixture";
import {
  fixtureCustomizationPort,
  fixtureSchemaCoordinator,
} from "../records/fixture/metadata-projection";
import type { OrgContext } from "../tenancy/types";
import type { CustomizationCommand } from "./commands";
import { CustomizationService } from "./service";
import { fieldBase } from "./test-fields";

type SaveRule = Extract<CustomizationCommand, { type: "validationRule.save" }>;
const MESSAGE = "Enter a revenue of at least 100";

function setup() {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgSlug: "rules",
    orgName: "Rules",
    userId: "admin",
    role: "admin",
    timeZone: "Europe/Istanbul",
  };
  const records = (as = ctx, more: FixtureRecordServiceOptions = {}) =>
    createFixtureRecordService(as, { listMemberIds: async () => ["admin", "rep"], ...more });
  records();
  const run = (command: CustomizationCommand, module = "Leads", as = ctx) =>
    new CustomizationService(as, fixtureCustomizationPort(), true).execute(
      module,
      {
        expectedRevision: fixtureSchemaCoordinator().metadata.revision(ctx.orgId, module),
        command,
      },
      [command.type],
    );
  const rules = async (module = "Leads") =>
    (await fixtureCustomizationPort().readEffective(ctx.orgId, module)).validationRules;
  const save = async (rule: Partial<SaveRule["rule"]> = {}, module = "Leads") => {
    await run(
      {
        type: "validationRule.save",
        rule: {
          field: "field:Annual_Revenue",
          criteria: { field: "field:Annual_Revenue", comparator: "less_than", value: 100 },
          message: MESSAGE,
          executesOn: "create_edit",
          active: true,
          ...rule,
        },
      },
      module,
    );
    return (await rules(module)).at(-1)?.id as string;
  };
  return { ctx, records, run, rules, save };
}
const lead = (extra: RecordInput = {}): RecordInput => ({
  Last_Name: "Synthetic",
  Company: "Example",
  ...extra,
});
/** The newest record is the automatic master, so every write gets a moment of its own. */
const tickingClock = () => {
  let moment = Date.parse("2026-01-05T09:00:00Z");
  return () => {
    moment += 1000;
    return new Date(moment);
  };
};
const refused = {
  code: "validation",
  message: MESSAGE,
  fieldErrors: { Annual_Revenue: [MESSAGE] },
};

describe("validation rules", () => {
  it("refuse a new record and a change that breaks them, and store nothing", async () => {
    const t = setup();
    await t.save();
    const records = t.records();
    const before = await records.count("Leads", { viewId: "all-leads" });
    await expect(records.create("Leads", lead({ Annual_Revenue: 50 }))).rejects.toMatchObject(
      refused,
    );
    const kept = await records.create("Leads", lead({ Annual_Revenue: 100 }));
    await expect(
      records.update("Leads", kept.id, { Annual_Revenue: 99, City: "Izmir" }),
    ).rejects.toMatchObject(refused);
    expect((await records.get("Leads", kept.id)).fields).toMatchObject({
      Annual_Revenue: 100,
      City: null,
    });
    expect(await records.count("Leads", { viewId: "all-leads" })).toBe(before + 1);
    // Another organization has its own rules.
    await setup()
      .records()
      .create("Leads", lead({ Annual_Revenue: 50 }));
  });

  it("leave a record alone that broke the rule before it existed", async () => {
    const t = setup();
    const records = t.records();
    const old = await records.create("Leads", lead({ Annual_Revenue: 5 }));
    await t.save();
    expect((await records.get("Leads", old.id)).fields.Annual_Revenue).toBe(5);
    await records.update("Leads", old.id, { City: "Izmir" });
    // A form sends the unchanged value along.
    await records.update("Leads", old.id, { City: "Bursa", Annual_Revenue: 5 });
    await expect(records.update("Leads", old.id, { Annual_Revenue: 6 })).rejects.toMatchObject(
      refused,
    );
    await records.changeOwner("Leads", [old.id], "rep");
    await records.delete("Leads", [old.id]);
    const [entry] = (await records.recycleBin.list({ page: 1, perPage: 10 })).entries;
    await records.recycleBin.restore([entry?.id as string]);
    expect((await records.get("Leads", old.id)).fields.City).toBe("Bursa");
  });

  it("look at every field of the condition, and only on the chosen occasion", async () => {
    const t = setup();
    const id = await t.save({
      executesOn: "edit",
      criteria: {
        groupOperator: "and",
        group: [
          { field: "field:Annual_Revenue", comparator: "is_empty", value: null },
          { field: "field:City", comparator: "equal", value: "Izmir" },
        ],
      },
    });
    const records = t.records();
    const record = await records.create("Leads", lead({ City: "Izmir" }));
    await records.update("Leads", record.id, { City: "Bursa" });
    await expect(records.update("Leads", record.id, { City: "Izmir" })).rejects.toMatchObject(
      refused,
    );
    await t.run({ type: "validationRule.activate", ruleId: id, active: false });
    await records.update("Leads", record.id, { City: "Izmir" });
    await t.run({ type: "validationRule.activate", ruleId: id, active: true });
    await t.run({ type: "validationRule.delete", ruleId: id });
    expect(await t.rules()).toEqual([]);
  });

  it("keep their fields out of a mass update", async () => {
    const t = setup();
    const records = t.records();
    const { id } = await records.create("Leads", lead());
    await t.save({
      criteria: {
        groupOperator: "and",
        group: [
          { field: "field:Annual_Revenue", comparator: "less_than", value: 100 },
          { field: "field:Lead_Source", comparator: "is_not_empty", value: null },
        ],
      },
    });
    for (const [name, value] of [
      ["Annual_Revenue", 500],
      ["Lead_Source", null],
    ] as const)
      await expect(records.massUpdate("Leads", [id], { [name]: value })).rejects.toMatchObject({
        fieldErrors: {
          [name]: ["Field cannot be updated as it is associated with a validation rule"],
        },
      });
    await records.massUpdate("Leads", [id], { Rating: "Active" });
  });

  it("give way to automation, journeys and cadences, not to a web form or a portal", async () => {
    const t = setup();
    await t.save();
    const input = lead({ Annual_Revenue: 1 });
    for (const source of ["automation", "recurrence", "journey"] as const)
      await t.records(t.ctx, { system: true, source }).create("Leads", input);
    await t
      .records(t.ctx, {
        actor: {
          kind: "cadence",
          id: "c",
          ownerId: "admin",
          cadenceId: "c",
          module: "Leads",
        } as never,
      })
      .create("Leads", input);
    await expect(
      t.records(t.ctx, { system: true, source: "webform" }).create("Leads", input),
    ).rejects.toMatchObject(refused);
    await expect(
      t
        .records(t.ctx, { actor: { kind: "webform", formId: "f", module: "Leads" } as never })
        .create("Leads", input),
    ).rejects.toMatchObject(refused);
  });

  it("stop a merge that would break them and turn an automatic one into a conflict", async () => {
    const t = setup();
    const records = t.records(t.ctx, { now: tickingClock() });
    const other = await records.create(
      "Leads",
      lead({ Email: "a@example.test", Annual_Revenue: 10 }),
    );
    const master = await records.create("Leads", lead({ Email: "a@example.test", City: "Izmir" }));
    await t.save();
    await expect(
      records.merge("Leads", {
        masterId: master.id,
        duplicateIds: [other.id],
        values: {},
        sources: { Annual_Revenue: other.id },
      }),
    ).rejects.toMatchObject(refused);
    expect((await records.get("Leads", other.id)).id).toBe(other.id);
    const result = await records.deduplicate("Leads", ["Email"]);
    expect(result.mergedGroups).toBe(0);
    expect(result.conflicts).toHaveLength(1);
    // Without the value that breaks the rule the merge goes through.
    await records.merge("Leads", { masterId: master.id, duplicateIds: [other.id], values: {} });
  });

  it("let an automatic merge keep a value its master already had", async () => {
    const t = setup();
    const records = t.records(t.ctx, { now: tickingClock() });
    await records.create("Leads", lead({ Email: "a@example.test", City: "Izmir" }));
    const master = await records.create(
      "Leads",
      lead({ Email: "a@example.test", Annual_Revenue: 10 }),
    );
    await t.save();
    expect((await records.deduplicate("Leads", ["Email"])).mergedGroups).toBe(1);
    expect((await records.get("Leads", master.id)).fields).toMatchObject({
      Annual_Revenue: 10,
      City: "Izmir",
    });
  });

  it("stop the whole conversion of a lead when a new record breaks them", async () => {
    const t = setup();
    await t.save(
      {
        field: "field:Phone",
        criteria: { field: "field:Phone", comparator: "is_empty", value: null },
        message: "Phone first",
      },
      "Accounts",
    );
    const records = t.records();
    const bare = await records.create("Leads", lead());
    const input = {
      account: { create: { Account_Name: "Example" } },
      contact: { create: { Last_Name: "Synthetic" } },
    };
    await expect(records.convertLead(bare.id, input)).rejects.toMatchObject({
      message: "Phone first",
    });
    expect((await records.get("Leads", bare.id)).fields.Converted__s).not.toBe(true);
    await records.update("Leads", bare.id, { Phone: "0232" });
    await records.convertLead(bare.id, input);
  });

  it("travel with the module, without the ones that name a hidden field", async () => {
    const t = setup();
    await t.save();
    await t.save({ active: false });
    const { validationRules } = await t.records().getModule("Leads");
    expect(validationRules).toEqual([
      {
        id: expect.any(String),
        field: "Annual_Revenue",
        criteria: { field: "Annual_Revenue", comparator: "less_than", value: 100 },
        message: MESSAGE,
        executesOn: "create_edit",
      },
    ]);
    const data: AccessData = {
      orgId: t.ctx.orgId,
      userId: "rep",
      version: 1,
      profile: { id: "p", kind: "standard", permissions: standardPermissions() },
      fieldRows: [{ module: "Leads", field: "Annual_Revenue", access: "hidden" }],
      roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: false }],
      members: [{ userId: "rep", roleId: "r", profileId: "p" }],
      groupMembers: [],
      defaults: [{ module: "Leads", level: "public_read_write_delete" }],
      rules: [],
    };
    const snapshot = buildAccessSnapshot(data);
    const rep = t.records(
      { ...t.ctx, userId: "rep", role: "member" },
      { access: async () => snapshot },
    );
    expect((await rep.getModule("Leads")).validationRules).toEqual([]);
    expect((await rep.getModuleProjection("Leads")).validationRules).toEqual([]);
  });

  it("belong to administrators and name real, comparable fields", async () => {
    const t = setup();
    const id = await t.save();
    const saved = (await t.rules())[0];
    expect(saved).toMatchObject({ id, createdBy: "admin", modifiedBy: "admin" });
    const [audit] = fixtureCustomizationPort().auditEntries(t.ctx.orgId, "Leads").slice(-1);
    expect(audit).toMatchObject({ actorId: "admin", operation: "validationRule.save" });
    const {
      id: _,
      createdBy,
      createdTime,
      modifiedBy,
      modifiedTime,
      ...rule
    } = saved as NonNullable<typeof saved>;
    const change = { type: "validationRule.save", rule } as const;
    await expect(
      t.run(change, "Leads", { ...t.ctx, userId: "rep", role: "member" }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(t.run({ ...change, ruleId: "missing" })).rejects.toMatchObject({
      code: "not_found",
    });
    for (const bad of [
      { field: "field:Nothing" },
      { field: "field:Record_Image" },
      { criteria: { field: "field:City", comparator: "less_than" as const, value: 1 } },
      { criteria: { field: "City", comparator: "is_empty" as const, value: null } },
      { message: " " },
    ])
      await expect(t.run({ ...change, rule: { ...rule, ...bad } })).rejects.toMatchObject({
        code: "validation",
      });
    await expect(t.run(change, "Attachments")).rejects.toMatchObject({ code: "validation" });
    expect(await t.rules()).toHaveLength(1);
  });

  it("hold on to the fields they use", async () => {
    const t = setup();
    await t.run({
      type: "field.create",
      field: { ...fieldBase, apiName: "Note", label: "Note", dataType: "text" },
    });
    const note = (await t.records().getModuleProjection("Leads")).fields.find(
      (field) => field.apiName === "Note",
    )?.id as string;
    const id = await t.save({ criteria: { field: note, comparator: "is_empty", value: null } });
    await expect(t.run({ type: "field.retire", fieldId: note })).rejects.toMatchObject({
      messageKey: "usedByValidationRule",
      messageValues: { field: "Annual Revenue" },
    });
    await t.run({ type: "validationRule.delete", ruleId: id });
    await t.run({ type: "field.retire", fieldId: note });
  });
});
