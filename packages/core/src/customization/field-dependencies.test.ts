import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { RecordInput } from "../records";
import { projectMetadataForViewer } from "../records/access-projection";
import { dependentWrites, offeredOptions, settleDependencies } from "../records/field-dependencies";
import { createFixtureRecordService, type FixtureRecordServiceOptions } from "../records/fixture";
import {
  fixtureCustomizationPort,
  fixtureSchemaCoordinator,
} from "../records/fixture/metadata-projection";
import type { OrgContext } from "../tenancy/types";
import type { CustomizationCommand } from "./commands";
import { CustomizationService } from "./service";
import { addTestFields, fieldBase } from "./test-fields";

function setup() {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgSlug: "mappings",
    orgName: "Mappings",
    userId: "admin",
    role: "admin",
    timeZone: "Europe/Istanbul",
  };
  const records = (more: FixtureRecordServiceOptions = {}) =>
    createFixtureRecordService(ctx, { listMemberIds: async () => ["admin"], ...more });
  records();
  const run = (command: CustomizationCommand, allowed = true) =>
    new CustomizationService(ctx, fixtureCustomizationPort(), allowed).execute(
      "Leads",
      {
        expectedRevision: fixtureSchemaCoordinator().metadata.revision(ctx.orgId, "Leads"),
        command,
      },
      [command.type],
    );
  const effective = () => fixtureCustomizationPort().readEffective(ctx.orgId, "Leads");
  const save = async (
    parent: string,
    child: string,
    values: Record<string, string[]>,
    ruleId?: string,
  ) => {
    await run({
      type: "fieldDependency.save",
      ...(ruleId ? { ruleId } : {}),
      rule: { parent: `field:${parent}`, child: `field:${child}`, values },
    });
    return (await effective()).fieldDependencies.at(-1)?.id as string;
  };
  return { ctx, records, run, effective, save };
}
const lead = (extra: RecordInput = {}): RecordInput => ({
  Last_Name: "Synthetic",
  Company: "Example",
  ...extra,
});
const BY_SOURCE = { "Cold Call": ["Contacted", "Lost Lead"], "Trade Show": ["Pre-Qualified"] };
const misfit = {
  code: "validation",
  fieldErrors: { Lead_Status: [expect.stringContaining("not available")] },
};

describe("field dependencies", () => {
  it("are saved, edited and deleted by administrators, with their author", async () => {
    const t = setup();
    const id = await t.save("Lead_Source", "Lead_Status", { ...BY_SOURCE, Partner: [] });
    expect((await t.effective()).fieldDependencies).toMatchObject([
      {
        id,
        parent: "field:Lead_Source",
        child: "field:Lead_Status",
        values: BY_SOURCE,
        modifiedBy: "admin",
      },
    ]);
    await t.save("Lead_Source", "Lead_Status", { "Cold Call": ["Contacted"] }, id);
    expect((await t.effective()).fieldDependencies[0]?.values).toEqual({
      "Cold Call": ["Contacted"],
    });
    await expect(
      t.run({ type: "fieldDependency.delete", ruleId: id }, false),
    ).rejects.toMatchObject({ code: "forbidden" });
    await t.run({ type: "fieldDependency.delete", ruleId: id });
    expect((await t.effective()).fieldDependencies).toEqual([]);
    expect((await setup().effective()).fieldDependencies).toEqual([]);
  });

  it("refuse unknown values, a second parent and a circle", async () => {
    const t = setup();
    await expect(
      t.save("Lead_Source", "Lead_Status", { "Cold Call": ["Nowhere"] }),
    ).rejects.toMatchObject({ code: "validation" });
    await expect(
      t.save("Company", "Lead_Status", { "Cold Call": ["Contacted"] }),
    ).rejects.toMatchObject({ code: "validation" });
    await t.save("Lead_Source", "Lead_Status", BY_SOURCE);
    await expect(t.save("Industry", "Lead_Status", { ERP: ["Contacted"] })).rejects.toMatchObject({
      code: "validation",
    });
    await expect(
      t.save("Lead_Status", "Lead_Source", { Contacted: ["Cold Call"] }),
    ).rejects.toMatchObject({ code: "validation" });
  });

  it("refuse a chosen child that does not fit and clear one left behind", async () => {
    const t = setup();
    const records = t.records();
    const old = await records.create(
      "Leads",
      lead({ Lead_Source: "Cold Call", Lead_Status: "Pre-Qualified" }),
    );
    await t.save("Lead_Source", "Lead_Status", BY_SOURCE);
    await expect(
      records.create("Leads", lead({ Lead_Source: "Cold Call", Lead_Status: "Pre-Qualified" })),
    ).rejects.toMatchObject(misfit);
    // A pair from before the mapping stays until one of the two changes.
    await records.update("Leads", old.id, { City: "Bursa" });
    expect((await records.get("Leads", old.id)).fields.Lead_Status).toBe("Pre-Qualified");

    const { id } = await records.create(
      "Leads",
      lead({ Lead_Source: "Cold Call", Lead_Status: "Contacted" }),
    );
    await expect(
      records.update("Leads", id, { Lead_Status: "Pre-Qualified" }),
    ).rejects.toMatchObject(misfit);
    await expect(
      records.massUpdate("Leads", [id], { Lead_Status: "Pre-Qualified" }),
    ).rejects.toMatchObject({ code: "validation" });
    await records.update("Leads", id, { Lead_Source: "Trade Show" });
    expect((await records.get("Leads", id)).fields.Lead_Status).toBeNull();
    await records.update("Leads", id, { Lead_Status: "Pre-Qualified" });
    await records.massUpdate("Leads", [id], { Lead_Source: "Cold Call" });
    expect((await records.get("Leads", id)).fields.Lead_Status).toBeNull();
    // A parent value without a mapping offers everything.
    await records.update("Leads", id, { Lead_Source: "Partner", Lead_Status: "Pre-Qualified" });
  });

  it("stop neither automated work nor web forms; the value that does not fit is left out", async () => {
    const t = setup();
    await t.save("Lead_Source", "Lead_Status", BY_SOURCE);
    for (const source of ["automation", "webform"] as const) {
      const saved = await t
        .records({ source })
        .create("Leads", lead({ Lead_Source: "Cold Call", Lead_Status: "Pre-Qualified" }));
      expect(saved.fields.Lead_Status).toBeNull();
    }
  });

  it("settle a whole chain and keep the fields in use from being removed", async () => {
    const t = setup();
    const records = t.records();
    await t.save("Lead_Source", "Lead_Status", BY_SOURCE);
    await t.save("Lead_Status", "Rating", { Contacted: ["Active"], "-None-": ["Acquired"] });
    const { id } = await records.create(
      "Leads",
      lead({ Lead_Source: "Cold Call", Lead_Status: "Contacted", Rating: "Active" }),
    );
    await records.update("Leads", id, { Lead_Source: "Trade Show" });
    expect((await records.get("Leads", id)).fields).toMatchObject({
      Lead_Status: null,
      Rating: null,
    });
    await expect(t.run({ type: "field.retire", fieldId: "field:Rating" })).rejects.toMatchObject({
      code: "validation",
    });
  });

  it("hold beside the rows of a subform, whose columns take no part", async () => {
    const t = setup();
    await t.save("Lead_Source", "Lead_Status", BY_SOURCE);
    const options = [
      { displayValue: "Contacted", storedValue: "Contacted" },
      { displayValue: "Pre-Qualified", storedValue: "Pre-Qualified" },
    ];
    await addTestFields(t.ctx, "Leads", [
      {
        ...{ ...fieldBase, massUpdate: false, apiName: "Steps", label: "Steps" },
        ...{ dataType: "subform", acceptsJsonArray: true },
        subform: {
          ...{ type: "standard", maxRows: 5, reorder: true },
          // The same names as the pair of the lead itself.
          columns: [
            { apiName: "Lead_Source", label: "Source", dataType: "text" },
            { apiName: "Lead_Status", label: "Status", dataType: "picklist", picklist: options },
          ],
        },
      },
    ]);
    const subform = (await t.effective()).fields.find(({ apiName }) => apiName === "Steps");
    for (const child of [subform?.id ?? "", "Steps.Lead_Status"])
      await expect(
        t.run({
          type: "fieldDependency.save",
          rule: { parent: "field:Lead_Source", child, values: {} },
        }),
      ).rejects.toMatchObject({ code: "validation" });

    const records = t.records();
    const Steps = [{ Lead_Source: "Cold Call", Lead_Status: "Pre-Qualified" }] as never;
    const { id } = await records.create(
      "Leads",
      lead({ Lead_Source: "Cold Call", Lead_Status: "Contacted", Steps }),
    );
    await expect(
      records.update("Leads", id, { Lead_Status: "Pre-Qualified", Steps: null }),
    ).rejects.toMatchObject(misfit);
    await records.update("Leads", id, { Lead_Source: "Trade Show" });
    expect((await records.get("Leads", id)).fields).toMatchObject({
      Lead_Status: null,
      Steps: [{ Lead_Source: "Cold Call", Lead_Status: "Pre-Qualified" }],
    });
  });

  it("reach the reader by API name, without fields hidden from them", async () => {
    const t = setup();
    await t.save("Lead_Source", "Lead_Status", BY_SOURCE);
    const metadata = await t.records().getModule("Leads");
    expect(metadata.fieldDependencies).toEqual([
      { parent: "Lead_Source", child: "Lead_Status", values: BY_SOURCE },
    ]);
    const reader = projectMetadataForViewer(metadata, {
      hidden: new Set(["Lead_Source"]),
      readOnly: new Set(),
    });
    expect(reader.fieldDependencies ?? []).toEqual([]);
  });
});

describe("dependency rules", () => {
  const dependency = { parent: "A", child: "B", values: { x: ["1", "2"], "-None-": ["3"] } };
  const field = {
    apiName: "B",
    picklist: ["-None-", "1", "2", "3"].map((value) => ({
      displayValue: value,
      storedValue: value,
    })),
  };
  const offered = (A: string | null, more = {}) =>
    offeredOptions([{ ...dependency, ...more }], field, { A })?.map((item) => item.storedValue);

  it("offer the mapped values, everything for an unmapped one, and an order of their own", () => {
    expect(offered("x")).toEqual(["-None-", "1", "2"]);
    expect(offered(null)).toEqual(["-None-", "3"]);
    expect(offered("y")).toEqual(["-None-", "1", "2", "3"]);
    expect(offered("x", { ordered: true, values: { x: ["2", "1"] } })).toEqual([
      "-None-",
      "2",
      "1",
    ]);
  });

  it("keep what still fits of several values", () => {
    expect(dependentWrites([dependency], { A: "x", B: ["1", "3"] }, ["A"])).toEqual({ B: ["1"] });
    const fields = { A: "x", B: ["1", "3"] };
    expect(
      settleDependencies([dependency], fields, { A: null, B: ["1", "3"] }, { A: "x" }),
    ).toEqual({ misfits: [], cleared: ["B"] });
    expect(fields.B).toEqual(["1"]);
  });
});
