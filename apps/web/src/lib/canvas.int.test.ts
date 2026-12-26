import { getAccessSnapshot, listProfiles, putFieldPermissions } from "@crm/core/access";
import { build, type Draft, field, stack } from "@crm/core/canvas/build";
import type { CanvasRule } from "@crm/core/canvas/model";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { describe, expect, it } from "vitest";
import { getCanvas } from "./canvas";
import { designLayouts } from "./canvas-page";
import { getMadeModules } from "./made-modules";
import { getRecordService } from "./records";

const text = (value: string): Draft => ({ type: "text", content: { text: value } });

/** A design that names a field its viewer may not see in every way a design can. */
async function secretive() {
  const { ctx } = await createTestOrganization();
  const member = (await addAccessTestMember(ctx)).ctx;
  const { layoutId } = await getRecordService(ctx).getModuleProjection("Leads");
  const rule: CanvasRule = {
    id: "pr1",
    name: "Rich ones",
    active: true,
    effect: { kind: "style", style: { background: "#fee2e2" } },
    targets: ["p1"],
    criteria: { field: "Annual_Revenue", comparator: "greater_than", value: 1000 } as never,
  };
  const id = await getCanvas().create(ctx, {
    place: { kind: "detail", module: "Leads", layoutId, listStyle: null },
    name: "Secretive",
    definition: build(
      { gap: 8, maxWidth: null },
      [
        stack([field("Company"), field("Annual_Revenue", { caption: { text: "Riches" } })]),
        text("Annual Revenue"),
        text("Yıllık Gelir"),
        text("Free text"),
      ],
      [rule],
    ),
  });
  const standard = (await listProfiles(ctx)).find((profile) => profile.kind === "standard");
  if (!standard) throw new Error("No standard profile");
  await getCanvas().assign(ctx, "Leads", layoutId, {}, { [standard.id]: id });
  return { ctx, member, id, standardId: standard.id };
}

describe("designs and the rights of whoever looks", () => {
  it("shows the whole design to somebody who may see the field", async () => {
    const { member } = await secretive();
    const seen = JSON.stringify(await getCanvas().recordDesign(member, "Leads", null));
    for (const part of ["Company", "Annual_Revenue", "Riches", "Free text"])
      expect(seen).toContain(part);
  });

  it("names a hidden field nowhere, in no language", async () => {
    const { ctx, member, standardId } = await secretive();
    await putFieldPermissions(ctx, {
      profileId: standardId,
      module: "Leads",
      fields: [{ field: "Annual_Revenue", access: "hidden" }],
    });
    const seen = JSON.stringify(await getCanvas().recordDesign(member, "Leads", null));
    for (const part of ["Company", "Free text"]) expect(seen).toContain(part);
    for (const part of ["Annual", "Riches", "Gelir", "Rich ones", "1000"])
      expect(seen).not.toContain(part);
  });

  it("does not name a related list of a lookup the person may not see", async () => {
    const { ctx, member, id, standardId } = await secretive();
    const { layoutId } = await getRecordService(ctx).getModuleProjection("Leads");
    const design = await getCanvas().get(ctx, id);
    const definition = build({ gap: 8, maxWidth: null }, [
      field("Company"),
      { type: "related", list: "custom-CustomModule9-Secret1" },
      { type: "related", list: "linked-custommodule9-secret1" },
      { type: "related", list: "notes" },
    ]);
    await getCanvas().save(ctx, id, design.revision, { definition });
    await getCanvas().assign(ctx, "Leads", layoutId, { [standardId]: id }, { [standardId]: id });
    const seen = JSON.stringify(await getCanvas().recordDesign(member, "Leads", layoutId));
    expect(seen).toContain("notes");
    expect(seen.toLowerCase()).not.toContain("secret1");
  });

  it("lets only those who may customize modules design", async () => {
    const { member, id } = await secretive();
    expect((await getAccessSnapshot(member)).profileKind).toBe("standard");
    const canvas = getCanvas();
    for (const attempt of [
      () => canvas.list(member),
      () => canvas.get(member, id),
      () => canvas.rename(member, id, 1, "Mine"),
      () => canvas.setEnabled(member, id, false),
      () => canvas.remove(member, id),
    ])
      await expect(attempt()).rejects.toMatchObject({ name: "ForbiddenError" });
  });

  it("keeps organizations apart", async () => {
    const { id } = await secretive();
    const { ctx: stranger } = await createTestOrganization();
    await expect(getCanvas().get(stranger, id)).rejects.toMatchObject({ name: "NotFoundError" });
    expect(await getCanvas().recordDesign(stranger, "Leads", null)).toBeNull();
    expect((await getCanvas().list(stranger)).map((design) => design.id)).not.toContain(id);
  });

  it("designs the modules an organization made, and only those", async () => {
    const { ctx } = await createTestOrganization();
    const { ctx: stranger } = await createTestOrganization();
    const made = await getMadeModules(ctx).create({
      singular: "Vessel",
      plural: "Vessels",
      profileIds: (await listProfiles(ctx)).map(({ id }) => id),
      language: "en",
    });
    const names = async (who: typeof ctx) => (await designLayouts(who)).map(({ module }) => module);
    expect(await names(ctx)).toContain(made.apiName);
    expect(await names(stranger)).not.toContain(made.apiName);
  });
});
