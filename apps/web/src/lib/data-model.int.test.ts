import { addAccessTestMember, createTestOrganization, installTestApps } from "@crm/core/testing";
import { describe, expect, it } from "vitest";
import { readDataModel } from "./data-model";
import { getMadeModules } from "./made-modules";

describe("reading the data model", () => {
  it("lists the modules of the organization alone, and only for who may customize them", async () => {
    const { ctx } = await createTestOrganization();
    const other = await createTestOrganization();
    const { apiName } = await getMadeModules(ctx).create({
      ...{ singular: "Site", plural: "Sites", profileIds: [] },
    });
    const names = (await readDataModel(ctx)).map((module) => module.apiName);
    expect(names).toEqual(expect.arrayContaining(["Leads", "Events", "DealHistory", apiName]));
    // Nothing of an app that is not installed, neither its modules nor its fields.
    expect(names).not.toEqual(expect.arrayContaining(["Project_Milestones"]));
    const partnerField = async () =>
      (await readDataModel(ctx))
        .find((module) => module.apiName === "Leads")
        ?.fields.some((field) => field.apiName === "Partner_Company");
    expect(await partnerField()).toBe(false);
    await installTestApps(ctx, "prm");
    expect(await partnerField()).toBe(true);
    expect(new Set(names).size).toBe(names.length);
    expect((await readDataModel(other.ctx)).map((module) => module.apiName)).not.toContain(apiName);

    const member = (await addAccessTestMember(ctx)).ctx;
    await expect(readDataModel(member)).rejects.toMatchObject({ code: "permission_denied" });
  });
});
