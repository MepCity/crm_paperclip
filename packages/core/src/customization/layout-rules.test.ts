import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { RecordInput } from "../records";
import { projectMetadataForViewer } from "../records/access-projection";
import { createFixtureRecordService, type FixtureRecordServiceOptions } from "../records/fixture";
import {
  fixtureCustomizationPort,
  fixtureSchemaCoordinator,
} from "../records/fixture/metadata-projection";
import { layoutState } from "../records/layout-rules";
import type { OrgContext } from "../tenancy/types";
import type { CustomizationCommand } from "./commands";
import { CustomizationService } from "./service";
import { addTestFields, fieldBase, type NewField } from "./test-fields";

type SaveRule = Extract<CustomizationCommand, { type: "layoutRule.save" }>;
type Condition = SaveRule["rule"]["conditions"][number];

const source = (value: string) =>
  ({ field: "field:Lead_Source", comparator: "equal", value }) as const;
const condition = (more: Partial<Condition> = {}): Condition => ({
  criteria: source("Cold Call"),
  showFields: [],
  showSections: [],
  requireFields: ["field:Phone"],
  ...more,
});

function setup() {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgSlug: "rules",
    orgName: "Rules",
    userId: "admin",
    role: "admin",
    timeZone: "Europe/Istanbul",
  };
  const records = (more: FixtureRecordServiceOptions = {}) =>
    createFixtureRecordService(ctx, { listMemberIds: async () => ["admin"], ...more });
  records();
  const run = (command: CustomizationCommand) =>
    new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
      "Leads",
      {
        expectedRevision: fixtureSchemaCoordinator().metadata.revision(ctx.orgId, "Leads"),
        command,
      },
      [command.type],
    );
  const effective = () => fixtureCustomizationPort().readEffective(ctx.orgId, "Leads");
  const save = async (conditions = [condition()], rule: Partial<SaveRule["rule"]> = {}) => {
    await run({
      type: "layoutRule.save",
      rule: {
        name: "Calls",
        description: "",
        primaryField: "field:Lead_Source",
        active: true,
        conditions,
        ...rule,
      },
    });
    return (await effective()).layoutRules.at(-1)?.id as string;
  };
  const state = async (fields: RecordInput) => {
    const metadata = await records().getModule("Leads");
    return layoutState(
      metadata.layoutRules ?? [],
      { id: "", fields: { ...fields } },
      { userId: "admin", timeZone: "UTC", now: new Date() },
      new Map(metadata.fields.map((field) => [field.apiName, field])),
    );
  };
  return { ctx, records, run, effective, save, state };
}
const lead = (extra: RecordInput = {}): RecordInput => ({
  Last_Name: "Synthetic",
  Company: "Example",
  ...extra,
});
const missing = {
  code: "validation",
  reason: "mandatory",
  fieldErrors: { Phone: ["This field is required."] },
};

describe("layout rules", () => {
  it("require a field for a new record and for a change of the deciding field", async () => {
    const t = setup();
    const records = t.records();
    const old = await records.create("Leads", lead({ Lead_Source: "Cold Call" }));
    await t.save();
    await expect(records.create("Leads", lead({ Lead_Source: "Cold Call" }))).rejects.toMatchObject(
      missing,
    );
    // A record from before the rule is read and edited; only the rule's own fields ask.
    await records.update("Leads", old.id, { City: "Bursa", Lead_Source: "Cold Call" });
    const other = await records.create("Leads", lead({ Lead_Source: "Trade Show" }));
    await expect(
      records.update("Leads", other.id, { Lead_Source: "Cold Call" }),
    ).rejects.toMatchObject(missing);
    expect((await records.get("Leads", other.id)).fields.Lead_Source).toBe("Trade Show");
    await records.update("Leads", other.id, { Lead_Source: "Cold Call", Phone: "0212" });
    await expect(records.update("Leads", other.id, { Phone: null })).rejects.toMatchObject(missing);
    await setup()
      .records()
      .create("Leads", lead({ Lead_Source: "Cold Call" }));
  });

  it("do not bind automation, imports and web forms", async () => {
    const t = setup();
    await t.save();
    for (const options of [
      { source: "automation" },
      { source: "webform" },
      { layoutRules: false },
    ] as const)
      await t.records(options).create("Leads", lead({ Lead_Source: "Cold Call" }));
  });

  it("refuse mass updates of the deciding field and emptying a required one", async () => {
    const t = setup();
    const records = t.records();
    const { id } = await records.create("Leads", lead());
    await t.save();
    await expect(
      records.massUpdate("Leads", [id], { Lead_Source: "Cold Call" }),
    ).rejects.toMatchObject({
      fieldErrors: {
        Lead_Source: ["Field cannot be updated as it is associated with a layout rule"],
      },
    });
    await expect(records.massUpdate("Leads", [id], { Phone: null })).rejects.toMatchObject({
      code: "validation",
    });
    await records.massUpdate("Leads", [id], { Phone: "0212" });
  });

  it("hide fields and sections until a condition shows them", async () => {
    const t = setup();
    const section = (await t.effective()).layouts[0]?.sections.find((item) =>
      item.fields.includes("field:City"),
    );
    if (!section) throw new Error("Missing section");
    await t.save([
      condition({ showFields: ["field:Fax"], requireFields: [] }),
      condition({
        criteria: source("Trade Show"),
        showFields: ["field:Fax"],
        showSections: [section.id],
        requireFields: ["field:City"],
      }),
    ]);
    const none = await t.state({});
    expect([...none.hidden]).toEqual(expect.arrayContaining(["Fax", "City", "Street"]));
    expect(none.required.size).toBe(0);
    const call = await t.state({ Lead_Source: "Cold Call" });
    expect(call.hidden.has("Fax")).toBe(false);
    expect(call.hidden.has("City")).toBe(true);
    const show = await t.state({ Lead_Source: "Trade Show" });
    expect(show.hidden.size).toBe(0);
    expect([...show.required]).toEqual(["City"]);
    // A hidden field keeps what is stored in it.
    const records = t.records();
    const { id } = await records.create("Leads", lead({ Fax: "123" }));
    expect((await records.get("Leads", id)).fields.Fax).toBe("123");
  });

  it("hide an address with its parts, and ask for none of them", async () => {
    const t = setup();
    await t.save([
      condition({ criteria: source("Trade Show"), showFields: ["field:Address"] }),
      condition({ requireFields: ["field:City"] }),
    ]);
    const parts = ["Address", "City", "Coordinates", "Country", "Latitude", "Street", "Zip_Code"];
    const call = await t.state({ Lead_Source: "Cold Call" });
    expect([...call.hidden]).toEqual(expect.arrayContaining(parts));
    expect(call.required.size).toBe(0);
    expect((await t.state({ Lead_Source: "Trade Show" })).hidden.size).toBe(0);
    await t.records().create("Leads", lead({ Lead_Source: "Cold Call" }));
  });

  it("keep a part that is always required, or decides, in view", async () => {
    const t = setup();
    await t.run({ type: "field.patch", fieldId: "field:Street", properties: { required: true } });
    await t.save(
      [
        condition({
          criteria: { field: "field:City", comparator: "equal", value: "Bursa" },
          showFields: ["field:Address"],
        }),
      ],
      { primaryField: "field:City" },
    );
    const { hidden } = await t.state({});
    expect(hidden.has("Zip_Code")).toBe(true);
    expect([hidden.has("Street"), hidden.has("City")]).toEqual([false, false]);
  });

  it("take a field of the organization for no part of a built-in address", async () => {
    const t = setup();
    await addTestFields(t.ctx, "Leads", [
      { ...fieldBase, dataType: "text", apiName: "Code", label: "Code" } as NewField,
    ]);
    const { fields } = await t.records().getModule("Leads");
    const code = fields.find(({ apiName }) => apiName === "Code");
    expect(code?.custom).toBe(true);
    const own = (await t.effective()).fields.find(({ apiName }) => apiName === "Code")?.id ?? "";
    await t.save([
      condition({ criteria: source("Trade Show"), showFields: ["field:Address"] }),
      condition({ requireFields: [own] }),
    ]);
    const { hidden, required } = await t.state({ Lead_Source: "Cold Call" });
    expect([hidden.has("City"), hidden.has("Code")]).toEqual([true, false]);
    expect([...required]).toEqual(["Code"]);
    await expect(
      t.records().create("Leads", lead({ Lead_Source: "Cold Call" })),
    ).rejects.toMatchObject({ fieldErrors: { Code: ["This field is required."] } });
  });

  it.each([
    ["State", "Country"],
    ["Longitude", "Latitude"],
    ["Latitude", "Longitude"],
  ])("keep with a needed %s what it is entered with", async (part, other) => {
    const t = setup();
    await t.run({
      type: "field.patch",
      fieldId: `field:${part}`,
      properties: { required: true },
    });
    await t.save([condition({ showFields: ["field:Address"], requireFields: [] })]);
    const { hidden } = await t.state({});
    expect([part, other, "City"].map((name) => hidden.has(name))).toEqual([false, false, true]);
  });

  it("never ask for a field that another rule hides", async () => {
    const t = setup();
    await t.save();
    await t.save(
      [
        condition({
          criteria: source("Trade Show"),
          showFields: ["field:Phone"],
          requireFields: [],
        }),
      ],
      { name: "Phones" },
    );
    await t.records().create("Leads", lead({ Lead_Source: "Cold Call" }));
  });

  it.each([
    ["layoutRulePrimary", {}, { primaryField: "field:Owner" }],
    [
      "layoutRulePrimaryUnused",
      { criteria: { field: "field:City", comparator: "equal", value: "x" } },
      {},
    ],
    ["layoutRuleActions", { requireFields: [] }, {}],
    ["layoutRuleHides", { showFields: ["field:Last_Name"] }, {}],
    ["layoutRuleHides", { showFields: ["field:Lead_Source"] }, {}],
    ["layoutRuleRequires", { requireFields: ["field:Created_Time"] }, {}],
    [
      "ruleConditionLimit",
      { criteria: { groupOperator: "or", group: Array(6).fill(source("Cold Call")) } },
      {},
    ],
  ] as [string, Partial<Condition>, Partial<SaveRule["rule"]>][])(
    "refuse a rule that cannot work: %s",
    async (key, wrong, rule) => {
      const t = setup();
      const error = await t.save([condition(wrong)], rule).catch((cause) => cause);
      expect(JSON.stringify(error.fieldErrorTexts)).toContain(`"${key}"`);
      expect((await t.effective()).layoutRules).toEqual([]);
    },
  );

  it("keep the fields and sections they use from being deleted or made required", async () => {
    const t = setup();
    const layout = (await t.effective()).layouts[0];
    const section = layout?.sections.find((item) => item.fields.includes("field:City"));
    if (!layout || !section) throw new Error("Missing section");
    const id = await t.save([condition({ showSections: [section.id] })]);
    const without = {
      type: "layout.patch",
      layout: {
        ...structuredClone(layout),
        sections: structuredClone(layout.sections).filter((item) => item.id !== section.id),
      },
    } as unknown as CustomizationCommand;
    await expect(t.run(without)).rejects.toMatchObject({ code: "validation" });
    await expect(
      t.run({ type: "field.patch", fieldId: "field:City", properties: { required: true } }),
    ).rejects.toMatchObject({ code: "validation" });
    await t.run({ type: "layoutRule.activate", ruleId: id, active: false });
    expect((await t.records().getModule("Leads")).layoutRules).toBeUndefined();
    await t.run({ type: "layoutRule.delete", ruleId: id });
    await t.run(without);
  });

  it("tell a viewer nothing about hidden fields and ask only for what they can enter", async () => {
    const t = setup();
    await t.save([
      condition({ showFields: ["field:Fax"], requireFields: ["field:Phone", "field:Mobile"] }),
    ]);
    const metadata = await t.records().getModule("Leads");
    const view = (hidden: string[], readOnly: string[] = []) =>
      projectMetadataForViewer(metadata, {
        hidden: new Set(hidden),
        readOnly: new Set(readOnly),
      }).layoutRules;
    expect(view(["Lead_Source"])).toEqual([]);
    expect(view(["Fax"], ["Mobile"])?.[0]?.conditions[0]).toMatchObject({
      showFields: [],
      requireFields: ["Phone"],
    });
  });
});
