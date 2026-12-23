import { beforeEach, describe, expect, it } from "vitest";
import { PipelineService } from "../records/fixture/pipeline-service";
import type { OrgContext } from "../tenancy/types";
import {
  publishTestBlueprint,
  testDefinition,
  testOrg,
  testRecords,
  testSetup,
  testTransition,
} from "./testing";

const setup = testSetup();
const input = {
  name: "First contact",
  description: "",
  module: "Leads",
  field: "Lead_Status",
  criteria: null,
  continuous: false,
};
const head = { name: "First contact", description: "" };
let ctx: OrgContext;
const lead = (fields: Record<string, string> = {}) =>
  testRecords(ctx).create("Leads", { Last_Name: "Kaya", Company: "Kaya Ltd", ...fields });
const inside = async (id: string) => (await setup.get(ctx, id)).records;

beforeEach(() => {
  ctx = testOrg();
});

describe("blueprint setup", () => {
  it("starts every organization with two samples that are switched off", async () => {
    const samples = await setup.list(ctx);
    expect(samples.map(({ name, enabled }) => [name, enabled])).toEqual([
      ["Lead nurturing process", false],
      ["Task Process Management", false],
    ]);
    for (const sample of samples)
      await expect(setup.setEnabled(ctx, sample.id, true)).resolves.toMatchObject({
        blueprint: { enabled: true },
      });
  });

  it("creates a draft that takes no record in", async () => {
    const created = await setup.create(ctx, input);
    expect(created).toMatchObject({ enabled: false, published: null, records: 0 });
    await lead();
    expect(await inside(created.id)).toBe(0);
    await expect(setup.setEnabled(ctx, created.id, true)).rejects.toMatchObject({
      messageKey: "blueprintUnpublished",
    });
  });

  it("refuses a field that is no pick list, broken criteria and a taken name", async () => {
    await expect(setup.create(ctx, { ...input, field: "Email" })).rejects.toMatchObject({
      fieldErrors: { field: ["field"] },
    });
    await expect(setup.create(ctx, { ...input, module: "Nothing" })).rejects.toMatchObject({
      code: "validation",
    });
    await expect(
      setup.create(ctx, {
        ...input,
        criteria: { rows: [{ field: "Nope", comparator: "equal", value: "1" }], pattern: "1" },
      }),
    ).rejects.toMatchObject({ fieldErrors: { criteria: ["criteria"] } });
    await setup.create(ctx, input);
    await expect(setup.create(ctx, { ...input, name: "first CONTACT" })).rejects.toMatchObject({
      fieldErrors: { name: [expect.any(String)] },
    });
  });

  it("keeps a draft beside the published version, which records follow", async () => {
    const live = await publishTestBlueprint(setup, ctx);
    const draft = testDefinition([testTransition("other", [""], "Lost Lead")]);
    const saved = await setup.saveDraft(ctx, live.id, live.revision, {
      head: input,
      definition: draft,
    });
    expect(saved.draft?.transitions[0]?.id).toBe("other");
    expect(saved.published?.transitions).toHaveLength(3);
    const back = await setup.discardDraft(ctx, live.id, saved.revision);
    expect(back.draft).toBeNull();
  });

  it("refuses the second of two editors", async () => {
    const created = await setup.create(ctx, input);
    const change = { head, definition: testDefinition() };
    await setup.saveDraft(ctx, created.id, created.revision, change);
    await expect(setup.publish(ctx, created.id, created.revision, change)).rejects.toMatchObject({
      messageKey: "blueprintChanged",
    });
  });

  it("names what keeps a version from being published", async () => {
    const created = await setup.create(ctx, input);
    const publish = (definition: ReturnType<typeof testDefinition>) =>
      setup.publish(ctx, created.id, created.revision, { head, definition });
    await expect(publish(testDefinition([]))).rejects.toMatchObject({
      fieldErrors: { transitions: ["required"] },
    });
    await expect(
      publish(
        testDefinition([
          testTransition("a", [], "Contacted"),
          testTransition("b", [""], "No such value", {
            before: { owners: [], criteria: null },
            during: [
              { kind: "field", id: "1", field: "Lead_Status", required: true, validation: null },
              { kind: "field", id: "2", field: "Email", required: true, validation: null },
              { kind: "field", id: "3", field: "Email", required: true, validation: null },
            ],
            after: [{ kind: "field_update", field: "Nope", value: "x" }],
          }),
        ]),
      ),
    ).rejects.toMatchObject({
      fieldErrors: {
        "transitions.0.from": ["state"],
        "states.2": ["state_gone"],
        "transitions.1.owners": ["required"],
        "transitions.1.during.0": ["field"],
        "transitions.1.during.2": ["repeated"],
        "transitions.1.after.0": ["field"],
      },
    });
  });

  it("copies switched off, orders by module and keeps a deleted sample away", async () => {
    const live = await publishTestBlueprint(setup, ctx);
    const copy = await setup.copy(ctx, live.id, "Leads process copy");
    expect(copy).toMatchObject({ enabled: false, published: null, name: "Leads process copy" });
    expect(copy.draft?.transitions).toHaveLength(3);
    const leads = async () =>
      (await setup.list(ctx)).filter(({ module }) => module === "Leads").map(({ id }) => id);
    await setup.reorder(ctx, "Leads", [copy.id, live.id, "sample-leads"]);
    expect(await leads()).toEqual([copy.id, live.id, "sample-leads"]);
    await expect(setup.reorder(ctx, "Leads", [copy.id])).rejects.toMatchObject({
      code: "conflict",
    });
    await setup.remove(ctx, "sample-leads");
    await setup.remove(ctx, copy.id);
    expect(await leads()).toEqual([live.id]);
    await expect(setup.get(ctx, "sample-leads")).rejects.toMatchObject({ code: "not_found" });
  });

  it("belongs to one organization", async () => {
    const live = await publishTestBlueprint(setup, ctx);
    await expect(setup.get(testOrg(), live.id)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("records of a changed blueprint", () => {
  const free = async (id: string) =>
    testRecords(ctx).update("Leads", id, { Lead_Status: "Not Contacted" });

  it("finish the process after it is switched off, unless they are let out", async () => {
    const live = await publishTestBlueprint(setup, ctx);
    const { id } = await lead();
    expect(await inside(live.id)).toBe(1);
    await setup.setEnabled(ctx, live.id, false);
    await expect(free(id)).rejects.toMatchObject({ messageKey: "recordInBlueprint" });
    expect((await setup.setEnabled(ctx, live.id, false, "release")).released).toBe(1);
    await expect(free(id)).resolves.toBeTruthy();
  });

  it("move to the new version while it knows their state", async () => {
    const live = await publishTestBlueprint(setup, ctx);
    const known = await lead();
    const lost = await lead({ Lead_Status: "Contacted" });
    const next = testDefinition([testTransition("call", [""], "Lost Lead")]);
    const { released } = await setup.publish(ctx, live.id, live.revision, {
      head: { name: live.name, description: "" },
      definition: next,
    });
    expect(released).toBe(1);
    await expect(free(lost.id)).resolves.toBeTruthy();
    await expect(free(known.id)).rejects.toMatchObject({ code: "validation" });
  });

  it("are free once the blueprint is deleted", async () => {
    const live = await publishTestBlueprint(setup, ctx);
    const { id } = await lead();
    await setup.remove(ctx, live.id);
    await expect(free(id)).resolves.toBeTruthy();
    const { events } = await testRecords(ctx).history.list("Leads", id, { perPage: 25 });
    expect(events.map(({ payload }) => payload?.action).filter(Boolean)).toEqual([
      "left",
      "entered",
    ]);
  });

  it("can be put in and taken out in bulk", async () => {
    const early = await lead();
    const live = await publishTestBlueprint(setup, ctx);
    const { records } = await setup.candidates(ctx, live.id, "include", null, "kaya");
    expect(records).toEqual([{ id: early.id, name: "Kaya", state: "", stateLabel: "-None-" }]);
    expect(await setup.include(ctx, live.id, [early.id])).toBe(1);
    expect((await setup.candidates(ctx, live.id, "exclude")).total).toBe(1);
    expect(await setup.exclude(ctx, live.id, [early.id])).toBe(1);
    await free(early.id);
    await testRecords(ctx).update("Leads", early.id, { Lead_Status: "Contacted" });
    expect(await inside(live.id)).toBe(0);
  });
});

describe("stages of deals", () => {
  const deals = {
    ...input,
    name: "Deal process",
    module: "Deals",
    field: "Stage",
  };
  const definition = testDefinition([
    testTransition("analyse", ["Qualification"], "Needs Analysis"),
    testTransition("offer", ["Needs Analysis"], "Closed Won"),
  ]);
  const pipelines = () => new PipelineService(ctx);
  const add = async (name: string, stages: string[], more = {}) => {
    const { revision } = await pipelines().read();
    return pipelines().savePipeline(revision, { name, isDefault: false, stages, ...more });
  };
  const publish = async (more = {}) => {
    const { id, name, revision } = await setup.create(ctx, { ...deals, ...more });
    return setup.publish(ctx, id, revision, {
      head: { name, description: "" },
      definition,
    });
  };
  const deal = async (fields: Record<string, string> = {}) => {
    const { id } = await testRecords(ctx).create("Accounts", { Account_Name: "Kaya Ltd" });
    return testRecords(ctx).create("Deals", {
      Deal_Name: "Kaya",
      Account_Name: { module: "Accounts", id },
      Closing_Date: "2027-01-01",
      Stage: "Qualification",
      ...fields,
    });
  };

  it("go into the Standard pipeline with the first pipelines, and stay there", async () => {
    const { blueprint } = await publish();
    const first = await deal();
    await add("Renewals", ["Qualification", "Needs Analysis"]);
    expect(await setup.get(ctx, blueprint.id)).toMatchObject({ pipeline: "Standard", records: 1 });
    await deal({ Pipeline: "Renewals" });
    expect(await inside(blueprint.id)).toBe(1);
    // A deal that changes its pipeline is no longer part of the process.
    await testRecords(ctx).update("Deals", first.id, { Pipeline: "Renewals" });
    expect(await inside(blueprint.id)).toBe(0);
  });

  it("start the process of the pipeline they move to", async () => {
    const { pipelines: all } = await add("Renewals", [...definition.states.map((s) => s.value)]);
    await publish({ pipeline: "Standard" });
    const { blueprint } = await publish({ name: "Renewal process", pipeline: "Renewals" });
    const { id } = await deal();
    await testRecords(ctx).update("Deals", id, { Pipeline: "Renewals" });
    expect(await inside(blueprint.id)).toBe(1);
    // The same when their own pipeline is deleted with its process.
    const old = await add("Old", ["Qualification", "Needs Analysis", "Closed Won"]);
    await publish({ name: "Old process", pipeline: "Old" });
    await deal({ Pipeline: "Old" });
    await pipelines().remove(old.revision, old.pipelines[2]?.id as string, {
      to: all[1]?.id,
      stages: { Qualification: "Qualification" },
    });
    expect(await inside(blueprint.id)).toBe(2);
  });

  it("belong to one pipeline and its stages, which cannot go while a process uses them", async () => {
    const settings = await add("Renewals", ["Qualification", "Needs Analysis"]);
    const renewals = settings.pipelines[1];
    await expect(setup.create(ctx, { ...deals, pipeline: "Nope" })).rejects.toMatchObject({
      fieldErrors: { pipeline: ["field"] },
    });
    // The definition ends in a stage this pipeline does not have.
    await expect(publish({ pipeline: "Renewals" })).rejects.toMatchObject({ code: "validation" });
    await add("Renewals", ["Qualification", "Needs Analysis", "Closed Won"], { id: renewals?.id });
    const { blueprint } = await publish({ name: "Renewal process", pipeline: "Renewals" });
    await deal();
    expect(await inside(blueprint.id)).toBe(0);
    const { id } = await deal({ Pipeline: "Renewals" });
    expect(await inside(blueprint.id)).toBe(1);
    await expect(
      add("Renewals", ["Qualification", "Needs Analysis"], { id: renewals?.id }),
    ).rejects.toMatchObject({ fieldErrors: { stages: [expect.stringContaining("blueprint")] } });
    const { revision } = await pipelines().read();
    await pipelines().remove(revision, renewals?.id as string, {
      to: settings.pipelines[0]?.id,
      stages: { Qualification: "Qualification" },
    });
    await expect(setup.get(ctx, blueprint.id)).rejects.toMatchObject({ code: "not_found" });
    const moved = await testRecords(ctx).get("Deals", id);
    expect(moved.fields).toMatchObject({ Pipeline: "Standard", Stage: "Qualification" });
  });
});
