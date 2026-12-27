import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { getAccessSnapshot, listProfiles } from "../access";
import { getDb } from "../database";
import { ForbiddenError } from "../errors";
import { leadsMetadata } from "../records/fixture/metadata";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization } from "../testing";
import { fieldsOf } from "./access";
import { build, field, stack } from "./build";
import { CANVAS_LIMITS, type CanvasPlace, emptyDefinition } from "./model";
import { legacyReadyList } from "./ready-lists";
import { type CanvasDependencies, CanvasStaleError, createCanvasService } from "./service";

const PLACE: CanvasPlace = {
  kind: "detail",
  module: "Leads",
  layoutId: "Leads:layout:default",
  listStyle: null,
};
const PAGE = emptyDefinition(PLACE).page;
const text = (value: string) => ({ type: "text" as const, content: { text: value } });
const design = (value: string) => build(PAGE, [text(value), field("Company")]);

/** Standard members may not see the phone number. */
const deps: CanvasDependencies = {
  assertManager: async (ctx) => {
    if ((await getAccessSnapshot(ctx)).profileKind !== "administrator") throw new ForbiddenError();
  },
  module: async (ctx, module) => {
    if (!["Leads", "Contacts"].includes(module)) return null;
    const admin = (await getAccessSnapshot(ctx)).profileKind === "administrator";
    const fields = leadsMetadata.fields.filter((item) => admin || item.apiName !== "Phone");
    return {
      fields,
      layoutIds: [`${module}:layout:default`],
      readable: new Set(fields.map((item) => item.apiName)),
      hidden: new Set(admin ? [] : ["Phone"]),
      hiddenNames: admin ? [] : ["Phone"],
      opensList: () => true,
    };
  },
  fieldNames: async () => leadsMetadata.fields.map((item) => item.apiName),
};
const canvas = createCanvasService(deps);
const make = (ctx: OrgContext, name = "Design", definition: unknown = design("one")) =>
  canvas.create(ctx, { place: PLACE, name, definition });
const profileOf = async (ctx: OrgContext, kind: string) => {
  const found = (await listProfiles(ctx)).find((profile) => profile.kind === kind);
  if (!found) throw new Error(`No ${kind} profile`);
  return found.id;
};

it("stores a design and keeps every version", async () => {
  const { ctx } = await createTestOrganization();
  const id = await make(ctx);
  const first = await canvas.get(ctx, id);
  expect(first).toMatchObject({ name: "Design", revision: 1, parts: 2, orphaned: false });
  const second = await canvas.save(ctx, id, 1, { name: "Renamed", definition: design("two") });
  expect(second).toMatchObject({ name: "Renamed", revision: 2 });
  expect((await canvas.versions(ctx, id)).map((item) => item.revision)).toEqual([2, 1]);
  expect(await canvas.version(ctx, id, 1)).toEqual(first.definition);
  const restored = await canvas.restore(ctx, id, 2, 1);
  expect(restored).toMatchObject({ name: "Renamed", revision: 3 });
  expect(restored.definition).toEqual(first.definition);
});

it("refuses to save over somebody else's work", async () => {
  const { ctx } = await createTestOrganization();
  const other = (await addAccessTestMember(ctx, { profile: "administrator" })).ctx;
  const id = await make(ctx);
  await canvas.save(other, id, 1, { definition: design("theirs") });
  const mine = canvas.save(ctx, id, 1, { definition: design("mine") });
  await expect(mine).rejects.toBeInstanceOf(CanvasStaleError);
  await expect(mine).rejects.toMatchObject({ revision: 2, savedBy: other.userId });
  expect(JSON.stringify((await canvas.get(ctx, id)).definition)).toContain("theirs");
  // Saving over it on purpose keeps the other version in the history.
  await canvas.save(ctx, id, 2, { definition: design("mine") });
  expect(JSON.stringify(await canvas.version(ctx, id, 2))).toContain("theirs");
});

it("lets only one of two saves at the same time through", async () => {
  const { ctx } = await createTestOrganization();
  const id = await make(ctx);
  const saves = await Promise.allSettled(
    ["a", "b", "c"].map((value) => canvas.save(ctx, id, 1, { definition: design(value) })),
  );
  expect(saves.filter((save) => save.status === "fulfilled")).toHaveLength(1);
});

it("keeps only the newest versions", async () => {
  const { ctx } = await createTestOrganization();
  const id = await make(ctx);
  await getDb().execute(sql`
    INSERT INTO canvas_versions (organization_id, design_id, revision, name, definition)
    SELECT organization_id, id, n, name, definition FROM canvas_designs,
      generate_series(2, ${CANVAS_LIMITS.versions + 5}::int) n WHERE id = ${id}`);
  await getDb().execute(
    sql`UPDATE canvas_designs SET revision = ${CANVAS_LIMITS.versions + 5}::int WHERE id = ${id}`,
  );
  await canvas.save(ctx, id, CANVAS_LIMITS.versions + 5, { definition: design("x") });
  expect(await canvas.versions(ctx, id)).toHaveLength(CANVAS_LIMITS.versions);
});

it("shows a profile its design without what it may not see", async () => {
  const { ctx } = await createTestOrganization();
  const member = (await addAccessTestMember(ctx)).ctx;
  const id = await make(
    ctx,
    "With phone",
    build(PAGE, [stack([text("Call"), field("Phone")], { name: "Private" }), field("Company")]),
  );
  expect(await canvas.recordDesign(member, "Leads", null)).toBeNull();
  const standard = await profileOf(ctx, "standard");
  await canvas.assign(ctx, "Leads", PLACE.layoutId ?? "", {}, { [standard]: id });
  const seen = await canvas.recordDesign(member, "Leads", null);
  expect(JSON.stringify(seen)).toContain("Company");
  expect(JSON.stringify(seen)).not.toMatch(/Phone|Call|Private/);
  expect(await canvas.recordDesign(ctx, "Leads", null)).toBeNull();
  await canvas.setEnabled(ctx, id, false);
  expect(await canvas.recordDesign(member, "Leads", null)).toBeNull();
});

it("keeps what an editor may not see, also from an older version", async () => {
  const { ctx } = await createTestOrganization();
  const member = (await addAccessTestMember(ctx)).ctx;
  // The member may design here, but not see the phone number.
  const theirs = createCanvasService({ ...deps, assertManager: async () => {} });
  const id = await make(ctx, "Phone", build(PAGE, [field("Phone"), field("Company")]));
  const open = await theirs.get(member, id);
  expect(JSON.stringify(open.definition)).not.toContain("Phone");
  await theirs.save(member, id, 1, { definition: open.definition });
  expect(JSON.stringify((await canvas.get(ctx, id)).definition)).toContain("Phone");
  await canvas.save(ctx, id, 2, { definition: design("without") });
  const old = await theirs.version(member, id, 1);
  await theirs.save(member, id, 3, { definition: old });
  expect(JSON.stringify((await canvas.get(ctx, id)).definition)).toContain("Phone");
});

it("refuses an assignment made from an old state and one to another layout", async () => {
  const { ctx } = await createTestOrganization();
  const [one, two] = [await make(ctx, "One"), await make(ctx, "Two")];
  const layout = PLACE.layoutId ?? "";
  const [admin, standard] = [
    await profileOf(ctx, "administrator"),
    await profileOf(ctx, "standard"),
  ];
  await canvas.assign(ctx, "Leads", layout, {}, { [admin]: one });
  await expect(canvas.assign(ctx, "Leads", layout, {}, { [standard]: two })).rejects.toThrow(
    "changed the assignment",
  );
  expect(await canvas.assignments(ctx, "Leads", layout)).toEqual({ [admin]: one });
  await expect(
    canvas.assign(ctx, "Contacts", "Contacts:layout:default", {}, { [admin]: one }),
  ).rejects.toThrow("does not exist");
  await canvas.remove(ctx, one);
  expect(await canvas.assignments(ctx, "Leads", layout)).toEqual({});
});

it("is for managers only", async () => {
  const { ctx } = await createTestOrganization();
  const member = (await addAccessTestMember(ctx)).ctx;
  const id = await make(ctx);
  for (const work of [
    () => canvas.list(member),
    () => canvas.get(member, id),
    () => make(member),
    () => canvas.save(member, id, 1, { definition: design("x") }),
    () => canvas.rename(member, id, 1, "x"),
    () => canvas.copy(member, id, "x"),
    () => canvas.setEnabled(member, id, false),
    () => canvas.remove(member, id),
    () => canvas.versions(member, id),
    () => canvas.version(member, id, 1),
    () => canvas.restore(member, id, 1, 1),
    () => canvas.fit(member, PLACE, design("x")),
    () => canvas.assignments(member, "Leads", "x"),
    () => canvas.assign(member, "Leads", "x", {}, {}),
    () => canvas.rules(member),
  ])
    await expect(work()).rejects.toBeInstanceOf(ForbiddenError);
});

it("keeps organizations apart", async () => {
  const [{ ctx: one }, { ctx: two }] = [
    await createTestOrganization(),
    await createTestOrganization(),
  ];
  const id = await make(one);
  await expect(canvas.get(two, id)).rejects.toThrow("does not exist");
  await expect(canvas.save(two, id, 1, { definition: design("x") })).rejects.toThrow(
    "does not exist",
  );
  await expect(canvas.remove(two, id)).rejects.toThrow("does not exist");
  await expect(
    canvas.assign(
      two,
      "Leads",
      PLACE.layoutId ?? "",
      {},
      { [await profileOf(two, "standard")]: id },
    ),
  ).rejects.toThrow("does not exist");
  expect((await canvas.list(two)).some((item) => item.id === id)).toBe(false);
});

it("gives an organization its ready-made lists once", async () => {
  const { ctx } = await createTestOrganization();
  await Promise.all([canvas.listDesigns(ctx, "Leads"), canvas.listDesigns(ctx, "Leads")]);
  const lists = await canvas.listDesigns(ctx, "Leads");
  expect(lists.map((item) => item.listStyle)).toEqual(["custom", "tile", "table"]);
  await canvas.remove(ctx, lists[0]?.id ?? "");
  const off = await canvas.setEnabled(ctx, lists[1]?.id ?? "", false);
  expect(off.enabled).toBe(false);
  expect((await canvas.listDesigns(ctx, "Leads")).map((item) => item.listStyle)).toEqual(["table"]);
  expect((await canvas.list(ctx)).filter((item) => item.readyKey)).toHaveLength(14);
});

it("updates exact legacy list defaults for readers and keeps customized designs", async () => {
  const { ctx } = await createTestOrganization();
  const [custom] = await canvas.listDesigns(ctx, "Leads");
  if (!custom) throw new Error("Missing prepared list");
  const names = await deps.fieldNames(ctx, "Leads");
  const legacy = legacyReadyList("Leads", "custom", names);
  await getDb().execute(sql`
    UPDATE canvas_designs SET definition = ${JSON.stringify(legacy)}::jsonb
    WHERE organization_id = ${ctx.orgId} AND id = ${custom.id}`);

  const [current] = await canvas.listDesigns(ctx, "Leads");
  expect(current).toMatchObject({ id: custom.id, prepared: true });
  if (!current) throw new Error("Missing updated list");
  expect(fieldsOf(current.definition)).toEqual(
    expect.arrayContaining(["Designation", "Industry", "Phone"]),
  );
  const { ctx: member } = await addAccessTestMember(ctx, { profile: "standard" });
  const [visible] = await canvas.listDesigns(member, "Leads");
  if (!visible) throw new Error("Missing visible list");
  expect(fieldsOf(visible.definition)).not.toContain("Phone");

  await canvas.rename(ctx, custom.id, 1, "Named Layout");
  const [renamed] = await canvas.listDesigns(ctx, "Leads");
  expect(renamed).toMatchObject({ name: "Named Layout", prepared: true, readyKey: null });

  const editable = await canvas.get(ctx, custom.id);
  await canvas.save(ctx, custom.id, editable.revision, {
    definition: { ...editable.definition, page: { ...editable.definition.page, gap: 10 } },
  });
  const [saved] = await canvas.listDesigns(ctx, "Leads");
  if (!saved) throw new Error("Missing saved list");
  expect(saved.prepared).toBeUndefined();
  expect(saved.definition.page.gap).toBe(10);
});

it("copies, renames and refuses a name twice", async () => {
  const { ctx } = await createTestOrganization();
  const id = await make(ctx, "One");
  await expect(canvas.copy(ctx, id, "ONE")).rejects.toThrow("already has a design");
  const copy = await canvas.copy(ctx, id, "Two");
  expect((await canvas.get(ctx, copy)).definition).toEqual((await canvas.get(ctx, id)).definition);
  expect(await canvas.rename(ctx, copy, 1, "Three")).toMatchObject({ name: "Three", revision: 2 });
  await expect(canvas.rename(ctx, copy, 1, "Four")).rejects.toBeInstanceOf(CanvasStaleError);
});

it("fits an imported design to the module", async () => {
  const { ctx } = await createTestOrganization();
  const foreign = build(PAGE, [field("Company"), field("Not_Here"), text("Hi")]);
  const { definition, dropped } = await canvas.fit(ctx, PLACE, foreign);
  expect(dropped).toBe(1);
  await expect(make(ctx, "Imported", definition)).resolves.toBeTruthy();
  await expect(canvas.fit(ctx, PLACE, { version: 1 })).rejects.toThrow("not a valid design");
});

it("publishes form designs only when complete and assigns them independently of detail", async () => {
  const { ctx } = await createTestOrganization();
  const profile = await profileOf(ctx, "administrator");
  const place = { ...PLACE, kind: "form" } as const;
  const layout = PLACE.layoutId ?? "";
  const page = emptyDefinition(place).page;
  const id = await canvas.create(ctx, { place, name: "Form", definition: build(page, []) });
  const detail = await make(ctx);
  await expect(canvas.setEnabled(ctx, id, true)).rejects.toThrow("Last Name");
  expect(await canvas.recordDesign(ctx, "Leads", layout, "form")).toBeNull();
  await canvas.save(ctx, id, 1, {
    definition: build(
      page,
      leadsMetadata.fields
        .filter((item) => item.required && !item.readOnly)
        .map((item) => field(item.apiName)),
    ),
  });
  await canvas.setEnabled(ctx, id, true);
  await canvas.assign(ctx, "Leads", layout, {}, { [profile]: detail });
  await canvas.assign(ctx, "Leads", layout, {}, { [profile]: id }, "form");
  expect(await canvas.recordDesign(ctx, "Leads", layout)).toMatchObject({ id: detail });
  expect(await canvas.recordDesign(ctx, "Leads", layout, "form")).toMatchObject({ id });
});

it("returns active print designs only in the reader's organization, with field access applied", async () => {
  const { ctx } = await createTestOrganization();
  const { ctx: other } = await createTestOrganization();
  const { ctx: reader } = await addAccessTestMember(ctx, { profile: "standard" });
  const place = { ...PLACE, layoutId: null, kind: "print" } as const;
  const definition = build(emptyDefinition(place).page, [field("Company"), field("Phone")]);
  const first = await canvas.create(ctx, { place, name: "Print", definition });
  const second = await canvas.copy(ctx, first, "Other print");
  await canvas.setEnabled(ctx, second, false);
  const visible = await canvas.printDesigns(reader, "Leads");
  expect(visible.map(({ id }) => id)).toEqual([first]);
  expect(JSON.stringify(visible)).not.toContain("Phone");
  expect(await canvas.printDesigns(other, "Leads")).toEqual([]);
});

const templatePlace = { ...PLACE, kind: "templates" } as const;
const homePlace = { kind: "home", module: "Home", layoutId: null, listStyle: null } as const;
const required = [field("Company"), field("Last_Name")];
const withRequired = (value: string) => build(PAGE, [text(value), ...required]);
const leadsView = { module: "Leads", layoutId: "Leads:layout:default" };
const contactsView = { module: "Contacts", layoutId: "Contacts:layout:default" };

it("requires saved views and checks each destination's required fields atomically", async () => {
  const { ctx } = await createTestOrganization();
  const id = await canvas.create(ctx, {
    place: templatePlace,
    name: "Template",
    definition: design("Missing"),
  });
  const associated = await canvas.associateTemplate(ctx, id, 1, [contactsView, leadsView]);
  await expect(canvas.publishTemplate(ctx, id, associated.revision)).rejects.toThrow(
    "Save every associated view",
  );
  const views = await canvas.templateViews(ctx, id);
  let revision = associated.revision;
  for (const view of views) {
    revision = (await canvas.saveTemplateView(ctx, id, revision, view.id, view.draft)).revision;
  }
  await expect(canvas.publishTemplate(ctx, id, revision)).rejects.toThrow(/Contacts.*Last Name/);
  expect((await canvas.list(ctx)).filter((design) => design.kind === "form")).toEqual([]);
});

it("publishes independently of drafts, suspends linked forms, and preserves only detached forms on deletion", async () => {
  const { ctx } = await createTestOrganization();
  const id = await canvas.create(ctx, {
    place: templatePlace,
    name: "Template",
    definition: withRequired("Published"),
  });
  let { revision } = await canvas.associateTemplate(ctx, id, 1, [leadsView, contactsView]);
  const views = await canvas.templateViews(ctx, id);
  for (const view of views) {
    revision = (await canvas.saveTemplateView(ctx, id, revision, view.id, view.draft)).revision;
  }
  const first = await canvas.publishTemplate(ctx, id, revision);
  const lead = views.find(({ module }) => module === "Leads");
  const contact = views.find(({ module }) => module === "Contacts");
  if (!lead || !contact) throw new Error("Missing associated views.");
  const profile = await profileOf(ctx, "administrator");
  await canvas.assign(ctx, "Leads", lead.layoutId, {}, { [profile]: lead.id }, "form");
  await canvas.assign(ctx, "Contacts", contact.layoutId, {}, { [profile]: contact.id }, "form");
  await expect(
    canvas.save(ctx, lead.id, 1, { definition: withRequired("Direct edit") }),
  ).rejects.toBeInstanceOf(ForbiddenError);
  const next = await canvas.save(ctx, id, first.revision, {
    definition: withRequired("New draft"),
  });
  expect((await canvas.templateViews(ctx, id)).every((view) => !view.saved)).toBe(true);
  expect(JSON.stringify(await canvas.recordDesign(ctx, "Leads", lead.layoutId, "form"))).toContain(
    "Published",
  );
  await expect(canvas.publishTemplate(ctx, id, next.revision)).rejects.toThrow(
    "Save every associated view",
  );
  revision = next.revision;
  for (const view of await canvas.templateViews(ctx, id))
    revision = (await canvas.saveTemplateView(ctx, id, revision, view.id, view.draft)).revision;
  revision = (await canvas.publishTemplate(ctx, id, revision)).revision;
  expect(JSON.stringify(await canvas.recordDesign(ctx, "Leads", lead.layoutId, "form"))).toContain(
    "New draft",
  );
  const off = await canvas.setEnabled(ctx, id, false, revision);
  expect(await canvas.recordDesign(ctx, "Leads", lead.layoutId, "form")).toBeNull();
  const on = await canvas.setEnabled(ctx, id, true, off.revision);
  expect(await canvas.recordDesign(ctx, "Leads", lead.layoutId, "form")).not.toBeNull();
  revision = (await canvas.unsyncTemplateView(ctx, id, on.revision, lead.id, "Separate form"))
    .revision;
  await canvas.remove(ctx, id, revision);
  expect(await canvas.recordDesign(ctx, "Leads", lead.layoutId, "form")).toMatchObject({
    name: "Separate form",
  });
  expect(await canvas.recordDesign(ctx, "Contacts", contact.layoutId, "form")).toBeNull();
  await expect(canvas.get(ctx, contact.id)).rejects.toThrow("does not exist");
});

it("does not let another organization read, associate, or save a template mapping", async () => {
  const [{ ctx }, { ctx: stranger }] = await Promise.all([
    createTestOrganization(),
    createTestOrganization(),
  ]);
  const id = await canvas.create(ctx, {
    place: templatePlace,
    name: "Template",
    definition: withRequired("Local"),
  });
  await canvas.associateTemplate(ctx, id, 1, [leadsView]);
  const [view] = await canvas.templateViews(ctx, id);
  if (!view) throw new Error("Missing associated view.");
  await expect(canvas.get(stranger, id)).rejects.toThrow("does not exist");
  await expect(canvas.templateViews(stranger, id)).rejects.toThrow("does not exist");
  await expect(canvas.associateTemplate(stranger, id, 2, [contactsView])).rejects.toThrow(
    "does not exist",
  );
  await expect(canvas.saveTemplateView(stranger, id, 2, view.id, view.draft)).rejects.toThrow(
    "does not exist",
  );
});

it.each([
  ["templates", 10],
  ["home", 50],
] as const)("enforces the %s limit when writers race", async (kind, limit) => {
  const { ctx } = await createTestOrganization();
  const service = createCanvasService({ ...deps, assertHomeManager: deps.assertManager });
  const place = kind === "home" ? homePlace : templatePlace;
  const make = (index: number) =>
    service.create(ctx, {
      place,
      name: `Design ${index}`,
      definition: emptyDefinition(place),
    });
  for (let index = 1; index < limit; index++) await make(index);
  const raced = await Promise.allSettled([make(limit), make(limit + 1)]);
  expect(raced.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
  const refused = raced.find((result) => result.status === "rejected");
  expect(String(refused?.reason)).toContain(`at most ${limit}`);
  const stored = (await service.list(ctx, kind === "home" ? "home" : "module")).filter(
    (item) => item.kind === kind,
  );
  expect(stored).toHaveLength(limit);
  await expect(service.copy(ctx, stored[0]?.id ?? "", "Another")).rejects.toThrow(
    `at most ${limit}`,
  );
});
