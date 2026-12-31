import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { addTestFields, fieldBase } from "../../customization/test-fields";
import type { OrgContext } from "../../tenancy/types";
import type { RecordInput } from "../contract";
import { offeredOptions } from "../field-dependencies";
import { pipelinesOf } from "../pipelines";
import { createFixtureRecordService, type FixtureRecordServiceOptions } from "./index";
import { fixtureCustomizationPort } from "./metadata-projection";
import {
  PipelineService,
  type PipelineSettings,
  type StagesInput,
  saveForecastCategories,
} from "./pipeline-service";

function setup(role: OrgContext["role"] = "admin") {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgSlug: "pipelines",
    orgName: "Pipelines",
    userId: "admin",
    role,
    timeZone: "Europe/Istanbul",
  };
  const records = (more: FixtureRecordServiceOptions = {}) =>
    createFixtureRecordService(ctx, { listMemberIds: async () => ["admin"], ...more });
  records();
  const service = new PipelineService(ctx);
  const stages = async (change: (stages: StagesInput) => StagesInput) => {
    const { revision, stages: now } = await service.read();
    return service.saveStages(revision, change(now.map(({ deals: _, ...stage }) => stage)));
  };
  const pipeline = async (name: string, own: string[], more = {}) => {
    const { revision } = await service.read();
    return service.savePipeline(revision, { name, isDefault: false, stages: own, ...more });
  };
  let account: Promise<{ id: string }> | undefined;
  const deal = async (extra: RecordInput = {}, more?: FixtureRecordServiceOptions) => {
    account ??= records().create("Accounts", { Account_Name: "Synthetic" });
    return records(more).create("Deals", {
      Deal_Name: "Synthetic",
      Account_Name: { module: "Accounts", id: (await account).id },
      Closing_Date: "2026-12-31",
      Stage: "Qualification",
      Amount: 1000,
      ...extra,
    });
  };
  const restore = async () => {
    const { entries } = await records().recycleBin.list({});
    await records().recycleBin.restore(entries.map((entry) => entry.id));
  };
  const fields = async (id: string) => (await records().get("Deals", id)).fields;
  return { ctx, records, service, stages, pipeline, deal, fields, restore };
}
const named = (settings: PipelineSettings, name: string) =>
  settings.pipelines.find((pipeline) => pipeline.name === name);
const RENEWAL = ["Needs Analysis", "Negotiation/Review", "Closed Won", "Closed Lost"];

describe("stages", () => {
  it("move the deals that follow them to a new probability, and leave the others", async () => {
    const t = setup();
    const follows = await t.deal();
    const own = await t.deal({ Probability: 55 });
    const other = await t.deal({ Stage: "Needs Analysis" });
    const deleted = await t.deal();
    await t.records().delete("Deals", [deleted.id]);
    const before = (await t.fields(follows.id)).Modified_Time;
    await t.stages((stages) =>
      stages.map((stage) =>
        stage.label === "Qualification" ? { ...stage, probability: 30 } : stage,
      ),
    );
    expect(await t.fields(follows.id)).toMatchObject({
      Probability: 30,
      Expected_Revenue: 300,
      Modified_Time: before,
    });
    expect(await t.fields(own.id)).toMatchObject({ Probability: 55, Expected_Revenue: 550 });
    expect(await t.fields(other.id)).toMatchObject({ Probability: 20, Expected_Revenue: 200 });
    // New deals and stage changes use the new number at once.
    expect((await t.deal()).fields.Expected_Revenue).toBe(300);
    await t.records().update("Deals", other.id, { Stage: "Qualification" });
    expect(await t.fields(other.id)).toMatchObject({ Probability: 30, Expected_Revenue: 300 });
    expect((await setup().deal()).fields.Probability).toBe(10);
  });

  it("are added, renamed and put in order; the stored value stays", async () => {
    const t = setup();
    const { id } = await t.deal();
    await t.stages(([first, ...rest]) => [
      { label: "Site Visit", probability: 5, category: "Open", forecastCategory: "Best Case" },
      { ...(first as StagesInput[number]), label: "First Contact" },
      ...rest,
    ]);
    const stage = (await t.records().getModule("Deals")).fields.find(
      (field) => field.apiName === "Stage",
    );
    expect(stage?.picklist?.slice(0, 2)).toMatchObject([
      { storedValue: "Site Visit", stage: { probability: 5, forecastCategory: "Best Case" } },
      { storedValue: "Qualification", displayValue: "First Contact" },
    ]);
    expect((await t.fields(id)).Stage).toBe("Qualification");
    expect((await t.deal({ Stage: "Site Visit" })).fields.Probability).toBe(5);
    const history = (await t.records().getModule("DealHistory")).fields.find(
      (field) => field.apiName === "Stage",
    );
    expect(history?.picklist?.map((option) => option.displayValue)).toContain("First Contact");
  });

  it("refuse to lose a stage in use, repeated names and unfitting facts", async () => {
    const t = setup();
    await t.deal({ Stage: "Value Proposition" });
    const refused = async (change: (stages: StagesInput) => StagesInput) =>
      expect(t.stages(change)).rejects.toMatchObject({ code: "validation" });
    await refused((stages) => stages.filter((stage) => stage.label !== "Value Proposition"));
    await refused((stages) => stages.map((stage) => ({ ...stage, label: "Same" })));
    await refused((stages) => stages.map((stage) => ({ ...stage, probability: 101 })));
    await refused((stages) => stages.map((stage) => ({ ...stage, probability: 1.5 })));
    await refused((stages) => stages.map((stage) => ({ ...stage, forecastCategory: "Closed" })));
    await refused((stages) => stages.filter((stage) => stage.category === "Open"));
    await expect(t.service.saveStages("v1:99", [])).rejects.toBeDefined();
    await expect(new PipelineService({ ...t.ctx, role: "member" }).read()).rejects.toMatchObject({
      code: "permission_denied",
    });
  });

  it("take forecast categories from the forecast settings into the same place", async () => {
    const t = setup();
    t.records();
    await saveForecastCategories(t.ctx, {
      Qualification: "Committed",
      "Closed Won": "Committed",
      "Needs Analysis": "Nonsense",
    });
    const { stages } = await t.service.read();
    const of = (value: string) => stages.find((stage) => stage.value === value)?.forecastCategory;
    expect([of("Qualification"), of("Closed Won"), of("Needs Analysis")]).toEqual([
      "Committed",
      "Closed",
      "Pipeline",
    ]);
  });
});

describe("pipelines", () => {
  it("start with Standard, which takes in every deal without touching its stage", async () => {
    const t = setup();
    const { id } = await t.deal({ Stage: "Closed Won" });
    const deleted = await t.deal();
    await t.records().delete("Deals", [deleted.id]);
    const settings = await t.pipeline("Renewals", RENEWAL);
    expect(settings.pipelines.map(({ name, isDefault }) => [name, isDefault])).toEqual([
      ["Standard", true],
      ["Renewals", false],
    ]);
    expect(await t.fields(id)).toMatchObject({ Stage: "Closed Won", Pipeline: "Standard" });
    await t.restore();
    expect((await t.fields(deleted.id)).Pipeline).toBe("Standard");
    const metadata = await t.records().getModule("Deals");
    expect(pipelinesOf(metadata).map(({ value }) => value)).toEqual(["Standard", "Renewals"]);
    const stage = metadata.fields.find((field) => field.apiName === "Stage");
    expect(
      offeredOptions(metadata.fieldDependencies, stage as never, { Pipeline: "Renewals" })?.map(
        (option) => option.storedValue,
      ),
    ).toEqual(RENEWAL);
    const names = metadata.layout.flatMap((section) => section.columns.flat());
    expect(names[names.indexOf("Stage") - 1]).toBe("Pipeline");
    expect(metadata.layoutArranged).toBeUndefined();
    expect((await setup().records().getModule("Deals")).fieldDependencies).toBeUndefined();
  });

  it("hold every write to the stages of the pipeline", async () => {
    const t = setup();
    await t.pipeline("Renewals", RENEWAL);
    expect((await t.deal()).fields.Pipeline).toBe("Standard");
    const misfit = { fieldErrors: { Stage: [expect.stringContaining("not part")] } };
    await expect(t.deal({ Pipeline: "Renewals" })).rejects.toMatchObject(misfit);
    const { id } = await t.deal({ Pipeline: "Renewals", Stage: "Needs Analysis" });
    await expect(t.records().update("Deals", id, { Stage: "Qualification" })).rejects.toMatchObject(
      misfit,
    );
    await expect(
      t.records().massUpdate("Deals", [id], { Stage: "Qualification" }),
    ).rejects.toMatchObject({ code: "validation" });
    // The other pipeline has the stage too: only the pipeline changes.
    await t.records().update("Deals", id, { Pipeline: "Standard" });
    expect(await t.fields(id)).toMatchObject({ Pipeline: "Standard", Stage: "Needs Analysis" });
    await t.records().update("Deals", id, { Stage: "Qualification" });
    await expect(t.records().update("Deals", id, { Pipeline: "Renewals" })).rejects.toMatchObject({
      reason: "mandatory",
      fieldErrors: { Stage: expect.anything() },
    });
    await t.records().update("Deals", id, { Pipeline: "Renewals", Stage: "Negotiation/Review" });
    expect(await t.fields(id)).toMatchObject({ Probability: 90, Expected_Revenue: 900 });
    // A cleared pipeline is no pipeline: the deal keeps its own.
    await t.records().update("Deals", id, { Pipeline: null });
    expect((await t.fields(id)).Pipeline).toBe("Renewals");
    await t.records({ source: "automation" }).update("Deals", id, { Stage: "Qualification" });
    expect((await t.fields(id)).Stage).toBe("Negotiation/Review");
  });

  it("hold beside links, whose change from the other record leaves both alone", async () => {
    const t = setup();
    await t.pipeline("Renewal", RENEWAL);
    await addTestFields(t.ctx, "Deals", [
      {
        ...{ ...fieldBase, massUpdate: false, apiName: "Partners", label: "Partners" },
        ...{ dataType: "multiselectlookup", acceptsJsonArray: true, relatedLabel: "Deals" },
        lookup: { module: "Accounts" },
      },
    ]);
    const { id } = await t.deal({ Pipeline: "Renewal", Stage: "Needs Analysis" });
    const partner = await t.records().create("Accounts", { Account_Name: "Partner" });
    await t.records().links.add("Accounts", partner.id, "Deals.Partners", [id]);
    expect(await t.fields(id)).toMatchObject({
      ...{ Pipeline: "Renewal", Stage: "Needs Analysis" },
      Partners: [{ id: partner.id, name: "Partner" }],
    });
    await expect(
      t.records().update("Deals", id, { Partners: null, Stage: "Qualification" }),
    ).rejects.toMatchObject({ code: "validation", fieldErrors: { Stage: [expect.anything()] } });
    expect((await t.fields(id)).Partners).toHaveLength(1);
  });

  it("give a deal without one the pipeline that has its stage", async () => {
    const t = setup();
    await t.pipeline("Renewals", RENEWAL, { isDefault: true });
    expect((await t.deal({ Stage: "Closed Won" })).fields.Pipeline).toBe("Renewals");
    expect((await t.deal()).fields.Pipeline).toBe("Standard");
    const lead = await t.records().create("Leads", { Last_Name: "Synthetic", Company: "Example" });
    const converted = await t.records().convertLead(lead.id, {
      account: { create: {} },
      contact: { create: {} },
      deal: {
        create: {
          Deal_Name: "Converted",
          Closing_Date: "2026-12-31",
          Stage: "Needs Analysis",
          Pipeline: "Standard",
        },
      },
    });
    expect((await t.fields(converted.dealId as string)).Pipeline).toBe("Standard");
  });

  it("move open deals to mapped stages when one is deleted; closed ones stay", async () => {
    const t = setup();
    let settings = await t.pipeline("Renewals", RENEWAL);
    const open = await t.deal({ Pipeline: "Renewals", Stage: "Negotiation/Review" });
    const won = await t.deal({ Pipeline: "Renewals", Stage: "Closed Won" });
    const binned = await t.deal({ Pipeline: "Renewals", Stage: "Needs Analysis" });
    await t.records().delete("Deals", [binned.id]);
    settings = await t.service.read();
    const [standard, renewals] = [named(settings, "Standard"), named(settings, "Renewals")];
    expect(renewals).toMatchObject({
      deals: 3,
      open: { "Negotiation/Review": 1, "Needs Analysis": 1 },
    });
    const remove = (id: string | undefined, input?: unknown) =>
      t.service.remove(settings.revision, id as string, input);
    await expect(remove(standard?.id)).rejects.toMatchObject({ code: "validation" });
    await expect(remove(renewals?.id)).rejects.toMatchObject({ code: "validation" });
    await expect(
      remove(renewals?.id, { to: standard?.id, stages: { "Negotiation/Review": "Qualification" } }),
    ).rejects.toMatchObject({ code: "validation" });
    const result = await remove(renewals?.id, {
      to: standard?.id,
      stages: { "Negotiation/Review": "Qualification", "Needs Analysis": "Value Proposition" },
    });
    expect(result).toMatchObject({ moved: 1, locked: 0 });
    expect(await t.fields(open.id)).toMatchObject({
      Pipeline: "Standard",
      Stage: "Qualification",
      Probability: 10,
      Expected_Revenue: 100,
    });
    expect(await t.fields(won.id)).toMatchObject({ Pipeline: "Renewals", Stage: "Closed Won" });
    // It can still be edited, and opens again in a pipeline that exists.
    await t.records().update("Deals", won.id, { Next_Step: "Call" });
    expect((await t.fields(won.id)).Pipeline).toBe("Renewals");
    await t.records().update("Deals", won.id, { Stage: "Qualification" });
    expect((await t.fields(won.id)).Pipeline).toBe("Standard");
    await t.restore();
    expect(await t.fields(binned.id)).toMatchObject({
      Pipeline: "Standard",
      Stage: "Value Proposition",
    });
    await expect(
      t.service.remove(result.settings.revision, standard?.id as string),
    ).rejects.toMatchObject({ code: "validation" });
  });

  it("leave deals under approval where they are", async () => {
    const t = setup();
    let settings = await t.pipeline("Renewals", RENEWAL);
    const { id } = await t.deal({ Pipeline: "Renewals", Stage: "Needs Analysis" });
    settings = await t.service.read();
    const service = new PipelineService(t.ctx, undefined, {
      assertEditable: async (ids) => {
        if (ids.includes(id)) throw new Error("locked");
      },
    });
    const result = await service.remove(
      settings.revision,
      named(settings, "Renewals")?.id as string,
      { to: named(settings, "Standard")?.id, stages: { "Needs Analysis": "Qualification" } },
    );
    expect(result).toMatchObject({ moved: 0, locked: 1 });
    expect((await t.fields(id)).Pipeline).toBe("Renewals");
  });

  it("change by name, order and stages, but keep stages with deals", async () => {
    const t = setup();
    let settings = await t.pipeline("Renewals", RENEWAL);
    const { id } = await t.deal({ Pipeline: "Renewals", Stage: "Needs Analysis" });
    const renewals = named(settings, "Renewals");
    settings = await t.pipeline("Extensions", RENEWAL, { id: renewals?.id });
    expect((await t.fields(id)).Pipeline).toBe("Renewals");
    expect(settings.pipelines[1]).toMatchObject({ name: "Extensions", value: "Renewals" });
    settings = await t.service.reorder(
      settings.revision,
      settings.pipelines.map((pipeline) => pipeline.id).reverse(),
    );
    expect(settings.pipelines.map(({ name }) => name)).toEqual(["Extensions", "Standard"]);
    for (const refused of [
      t.pipeline("Extensions", RENEWAL.slice(1), { id: renewals?.id }),
      t.pipeline("standard", RENEWAL),
      t.pipeline("Only closed", ["Closed Won"]),
      t.pipeline("Standard", RENEWAL, { id: named(settings, "Standard")?.id }),
      t.stages((stages) => stages.filter((stage) => stage.label !== "Negotiation/Review")),
    ])
      await expect(refused).rejects.toMatchObject({ code: "validation" });
    expect(
      fixtureCustomizationPort().readEffectiveSync(t.ctx.orgId, "Deals").pipelines,
    ).toHaveLength(2);
  });
});
