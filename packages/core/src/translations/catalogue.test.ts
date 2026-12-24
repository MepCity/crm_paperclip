import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { MadeModuleService } from "../records/fixture/made";
import type { OrgContext } from "../tenancy/types";
import { organizationNames } from "./catalogue";
import { nameKey } from "./model";

// Rights are in the database, which this file goes without; every app is installed here.
vi.mock("../access/context", () => ({ getAccessSnapshot: async () => ({}) }));

const context = (): OrgContext => ({
  orgId: randomUUID(),
  orgSlug: "names",
  orgName: "Names",
  userId: "maker",
  role: "admin",
});

it("holds the names of the modules an organization made, until it deletes them", async () => {
  const ctx = context();
  const service = new MadeModuleService(ctx, {
    steps: {
      assertProfiles: async () => {},
      access: async () => {},
      assertTeamspace: async () => {},
      team: async () => {},
      settingsUse: async () => ({
        workflowRules: 0,
        savedActions: 0,
        connectedWorkflows: 0,
        assignmentRules: 0,
        approvalProcesses: 0,
        wizards: 0,
        reports: 0,
        dashboardComponents: 0,
      }),
      cleanup: async () => {},
    },
    builtInNames: new Map(),
  });
  const { apiName } = await service.create({
    singular: "Project",
    plural: "Projects",
    profileIds: [],
  });
  const own = async (of: OrgContext) =>
    (await organizationNames(of)).names.filter(({ module }) => module === apiName);
  const names = await own(ctx);
  expect(names.map(({ key, source }) => [key, source])).toContainEqual([
    nameKey("Modules", apiName, "plural"),
    "Projects",
  ]);
  expect(names.map(({ source }) => source)).toContain("Project Name");
  expect(new Set(names.map(({ kind }) => kind))).toEqual(
    new Set(["Modules", "Layouts", "Sections", "Fields"]),
  );
  expect(await own(context())).toEqual([]);

  await service.delete(apiName);
  expect(await own(ctx)).toEqual([]);
  const { gone } = await organizationNames(ctx);
  expect(gone(nameKey("Fields", apiName, "Name"))).toBe(true);
  expect(gone(nameKey("Fields", "CustomModule99", "Name"))).toBe(false);
});
