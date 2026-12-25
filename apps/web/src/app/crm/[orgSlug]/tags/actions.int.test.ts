import type { OrgContext } from "@crm/core";
import {
  cloneProfile,
  getProfile,
  listProfiles,
  putFieldPermissions,
  putModuleDefaults,
  updateProfile,
} from "@crm/core/access";
import { listAudit } from "@crm/core/audit-log";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { getRecordService, getTagService } from "@/lib/records";
import { countTagRecordsAction, mutateTagCatalogueAction, readTagCatalogueAction } from "./actions";

const session = vi.hoisted(() => ({ ctx: undefined as unknown as OrgContext }));
vi.mock("@/lib/session", async (original) => ({
  ...(await original<object>()),
  requireOrgContext: async () => session.ctx,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

describe("tag catalogue actions with real access and record visibility", () => {
  let orgA: Awaited<ReturnType<typeof createTestOrganization>>;
  let orgB: Awaited<ReturnType<typeof createTestOrganization>>;
  let viewerCtx: OrgContext;
  let hiddenTagFieldCtx: OrgContext;
  let noLeadsViewCtx: OrgContext;

  const as = (ctx: OrgContext) => {
    const { accessVersion: _old, ...fresh } = ctx;
    session.ctx = fresh;
    return fresh;
  };

  beforeAll(async () => {
    orgA = await createTestOrganization();
    orgB = await createTestOrganization();

    await putModuleDefaults(orgA.ctx, {
      defaults: [{ module: "Leads", level: "private" }],
    });

    const standard = (await listProfiles(orgA.ctx)).find(({ kind }) => kind === "standard");
    if (!standard) throw new Error("Missing standard profile");
    const { permissions } = await getProfile(orgA.ctx, standard.id);

    // Standard member who can view Leads (no module customization).
    viewerCtx = (await addAccessTestMember(orgA.ctx, { profile: standard.id })).ctx;

    // Member whose profile hides the Tag field on Leads (field-level security).
    const hiddenProfile = await cloneProfile(orgA.ctx, {
      sourceProfileId: standard.id,
      name: "Hidden Tag Field",
    });
    await putFieldPermissions(orgA.ctx, {
      profileId: hiddenProfile.id,
      module: "Leads",
      fields: [{ field: "Tag", access: "hidden" }],
    });
    hiddenTagFieldCtx = (await addAccessTestMember(orgA.ctx, { profile: hiddenProfile.id })).ctx;

    // Member who cannot view Leads at all.
    const noLeadsProfile = await cloneProfile(orgA.ctx, {
      sourceProfileId: standard.id,
      name: "No Leads View",
    });
    await updateProfile(orgA.ctx, {
      profileId: noLeadsProfile.id,
      permissions: {
        ...permissions,
        modules: {
          ...permissions.modules,
          Leads: { view: false, create: false, edit: false, delete: false },
        },
      },
    });
    noLeadsViewCtx = (await addAccessTestMember(orgA.ctx, { profile: noLeadsProfile.id })).ctx;
  }, 60_000);

  it("counts only visible records for a tag, respects FLS and module permission, and isolates orgs", async () => {
    const admin = as(orgA.ctx);
    const created = await mutateTagCatalogueAction(orgA.org.slug, "Leads", {
      kind: "createMany",
      names: ["Visibility Tag", "Second Tag"],
    });
    if (created.status !== "success") throw new Error("Create failed");
    const tag = created.tags.find((item) => item.name === "Visibility Tag");
    if (!tag) throw new Error("Missing created tag");
    expect(tag.color).toBe("#969696");

    const adminRecords = getRecordService(admin);
    const adminLead = await adminRecords.create("Leads", {
      Last_Name: "Admin Lead",
      Company: "Org A",
    });
    const deletedLead = await adminRecords.create("Leads", {
      Last_Name: "Deleted Lead",
      Company: "Org A",
    });
    const viewerLead = await adminRecords.create("Leads", {
      Last_Name: "Viewer Lead",
      Company: "Org A",
      Owner: viewerCtx.userId,
    });

    const adminTags = getTagService(admin);
    await adminTags.addTags("Leads", adminLead.id, [tag.id]);
    await adminTags.addTags("Leads", deletedLead.id, [tag.id]);
    await adminTags.addTags("Leads", viewerLead.id, [tag.id]);
    await adminRecords.delete("Leads", [deletedLead.id]);

    // Admin sees both live records (deleted record excluded).
    as(orgA.ctx);
    expect(await countTagRecordsAction(orgA.org.slug, "Leads", tag.id)).toEqual({
      status: "success",
      count: 2,
    });

    // Under Private OWD, standard viewer counts only their own visible lead.
    as(viewerCtx);
    expect(await countTagRecordsAction(orgA.org.slug, "Leads", tag.id)).toEqual({
      status: "success",
      count: 1,
    });

    // Standard viewer without module customization gets read-only catalogue and cannot mutate.
    const viewerCatalogue = await readTagCatalogueAction(orgA.org.slug, "Leads");
    expect(viewerCatalogue).toMatchObject({ status: "success", canManage: false });
    const deniedRecolor = await mutateTagCatalogueAction(orgA.org.slug, "Leads", {
      kind: "recolor",
      id: tag.id,
      color: "#f17574",
    });
    expect(deniedRecolor.status).toBe("error");

    // Viewer with Tag field hidden by FLS gets 0.
    as(hiddenTagFieldCtx);
    expect(await countTagRecordsAction(orgA.org.slug, "Leads", tag.id)).toEqual({
      status: "success",
      count: 0,
    });

    // Viewer without Leads view permission is denied.
    as(noLeadsViewCtx);
    const deniedCount = await countTagRecordsAction(orgA.org.slug, "Leads", tag.id);
    expect(deniedCount.status).toBe("error");

    // Another organization cannot see or count org A's tag.
    as(orgB.ctx);
    const crossOrg = await countTagRecordsAction(orgB.org.slug, "Leads", tag.id);
    expect(crossOrg.status).toBe("error");

    // Admin recolour persists and writes a settings audit entry like rename.
    as(orgA.ctx);
    const recolored = await mutateTagCatalogueAction(orgA.org.slug, "Leads", {
      kind: "recolor",
      id: tag.id,
      color: "#63c57d",
    });
    expect(recolored).toMatchObject({
      status: "success",
      tags: expect.arrayContaining([expect.objectContaining({ id: tag.id, color: "#63c57d" })]),
    });
    const audit = await listAudit(orgA.ctx, { entity: "setting:tags" });
    expect(
      audit.entries.some(
        (entry) =>
          entry.action === "updated" &&
          entry.targetId === tag.id &&
          entry.targetName === "Visibility Tag",
      ),
    ).toBe(true);
  });
});
