import { expect, it } from "vitest";
import { getAccessSnapshot, toClientPermissions } from "../access";
import { fieldAccess, visibleOwnerIds } from "../access/evaluate";
import { closedModules, closedSetups } from "../access/team-setup";
import { adminPermitted, configures } from "../access-gate";
import { ForbiddenError, NotFoundError } from "../errors";
import { createFixtureRecordService } from "../records/fixture";
import { SegmentationService } from "../records/fixture/segmentation-service";
import { DEAL_REGISTRATIONS, PARTNER_COMPANIES, PARTNER_CONTACTS } from "../records/partners";
import { PROJECT_CHILD_MODULES, PROJECT_TASK_FIELDS, PROJECTS } from "../records/projects";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization, installTestApps } from "../testing";
import { appInstalled, closedFields, installApp, installedApps, offeredFields, removeApp } from ".";

const MODULES = [PARTNER_COMPANIES, PARTNER_CONTACTS, DEAL_REGISTRATIONS];
const PROJECT_MODULES = [PROJECTS, ...PROJECT_CHILD_MODULES];
const ALL = { viewId: "all-partner-companies", page: 1, perPage: 10 };
const records = (ctx: OrgContext) =>
  createFixtureRecordService(ctx, { access: () => getAccessSnapshot(ctx) });

it("closes what an app brings, also to administrators, until it is installed", async () => {
  const { ctx } = await createTestOrganization();
  const names = async () =>
    (await records(ctx).list(PARTNER_COMPANIES, ALL)).records.map(({ fields }) => fields.Email);
  expect(await installedApps(ctx)).toEqual([]);
  const before = await getAccessSnapshot(ctx);
  expect(before.closedApps).toEqual(new Set(["abm", "incentives", "prm", "projects"]));
  expect(visibleOwnerIds(before, PARTNER_COMPANIES)).toEqual({ all: false, owners: [] });
  expect(fieldAccess(before, "Deals", "Partner_Company")).toBe("hidden");
  expect(await closedFields(ctx, "Deals")).toEqual(new Set(["Partner_Company", "Partner_Contact"]));
  expect(await closedFields(ctx, "Contacts")).toEqual(new Set());
  const both = [
    { id: "field:Stage", apiName: "Stage" },
    { id: "field:Partner_Company", apiName: "Partner_Company" },
  ];
  expect(await offeredFields(ctx, "Deals", both)).toEqual(both.slice(0, 1));
  // A rule made before still names its field.
  const rule = [{ fieldId: "field:Partner_Company" }];
  expect(await offeredFields(ctx, "Deals", both, rule)).toEqual(both);
  expect(configures(before, PARTNER_COMPANIES)).toBe(false);
  expect(configures(before, "Leads")).toBe(true);
  expect(await closedModules(ctx)).toEqual(new Set([...MODULES, ...PROJECT_MODULES]));
  expect(await closedSetups(ctx)).toEqual(new Set([...MODULES, ...PROJECT_MODULES]));
  for (const right of ["managePartners", "manageIncentives", "manageAbm"] as const)
    expect(await adminPermitted(ctx, right, getAccessSnapshot)).toBe(false);
  expect(await adminPermitted(ctx, "managePortals", getAccessSnapshot)).toBe(true);
  const page = toClientPermissions(before, [...MODULES, "Leads"]);
  expect(Object.keys(page.modules)).toEqual(["Leads"]);
  expect(page.admin).toMatchObject({ managePartners: false, manageAbm: false });
  await expect(records(ctx).getModule(PARTNER_COMPANIES)).rejects.toThrow(NotFoundError);
  expect(await names()).toEqual([]);
  const deals = await records(ctx).getModule("Deals");
  expect(deals.fields.map(({ apiName }) => apiName)).not.toContain("Partner_Company");

  await installTestApps(ctx, "prm");
  expect(await installedApps(ctx)).toEqual([
    { id: "prm", installedBy: ctx.userId, installedAt: expect.any(String) },
  ]);
  const after = await getAccessSnapshot(ctx);
  expect(after.closedApps).toEqual(new Set(["abm", "incentives", "projects"]));
  expect(fieldAccess(after, "Deals", "Partner_Company")).toBe("read_write");
  expect(await closedFields(ctx, "Deals")).toEqual(new Set());
  expect(await adminPermitted(ctx, "managePartners", getAccessSnapshot)).toBe(true);
  expect(await adminPermitted(ctx, "manageIncentives", getAccessSnapshot)).toBe(false);
  expect(await closedModules(ctx)).toEqual(new Set(PROJECT_MODULES));
  // The sample records were there all the time.
  expect(await names()).toContain("partner-3@example.test");
});

it("keeps the records of a removed app", async () => {
  const { ctx } = await createTestOrganization();
  await installTestApps(ctx, "prm");
  const { id } = await records(ctx).create(PARTNER_COMPANIES, {
    Partner_Company_Name: "Reseller",
    Partner_Status: "Qualified",
    Email: "reseller@example.test",
  });
  expect(await removeApp(ctx, "prm")).toBe(true);
  expect(await removeApp(ctx, "prm")).toBe(false);
  await installTestApps(ctx);
  expect(await appInstalled(ctx.orgId, "prm")).toBe(false);
  await expect(records(ctx).get(PARTNER_COMPANIES, id)).rejects.toThrow();
  await installTestApps(ctx, "prm");
  expect((await records(ctx).get(PARTNER_COMPANIES, id)).fields.Partner_Company_Name).toBe(
    "Reseller",
  );
});

it("lets only administrators install, and only known apps", async () => {
  const { ctx } = await createTestOrganization();
  const member = await addAccessTestMember(ctx);
  await expect(installApp(member.ctx, "prm")).rejects.toThrow(ForbiddenError);
  await expect(removeApp(member.ctx, "prm")).rejects.toThrow(ForbiddenError);
  await expect(installApp(ctx, "voc")).rejects.toThrow(NotFoundError);
  expect(await installApp(ctx, "abm")).toBe(true);
  expect(await installApp(ctx, "abm")).toBe(false);
  // One organization's apps are nothing to another.
  const other = await createTestOrganization();
  expect(await installedApps(other.ctx)).toEqual([]);
});

it("closes projects with their rows and the plan of their tasks", async () => {
  const { ctx } = await createTestOrganization();
  expect(await closedFields(ctx, "Tasks")).toEqual(new Set(PROJECT_TASK_FIELDS));
  await expect(records(ctx).getModule(PROJECTS)).rejects.toThrow(NotFoundError);
  const segments = new SegmentationService(ctx, { access: () => getAccessSnapshot(ctx) });
  const counted = async () =>
    (await segments.choices()).flatMap(({ module, sources }) => [
      module,
      ...sources.map((source) => source.module),
    ]);
  expect(await counted()).toContain("Deals");
  expect(await counted()).not.toContain(PROJECTS);
  await installTestApps(ctx, "projects");
  expect(await counted()).toContain(PROJECTS);
  expect(await closedFields(ctx, "Tasks")).toEqual(new Set());
  const { id } = await records(ctx).create(PROJECTS, { Project_Name: "Factory" });
  await removeApp(ctx, "projects");
  await installTestApps(ctx);
  await expect(records(ctx).get(PROJECTS, id)).rejects.toThrow();
  await installTestApps(ctx, "projects");
  expect((await records(ctx).get(PROJECTS, id)).fields.Project_Name).toBe("Factory");
});
