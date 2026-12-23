import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { describe, expect, it } from "vitest";
import { readDataModel } from "./data-model";
import { getMadeModules } from "./made-modules";

describe("reading the data model", () => {
  it("lists the modules of the organization alone, and only for who may customize them", async () => {
    const { ctx } = await createTestOrganization();
    const other = await createTestOrganization();
    const { apiName } = await getMadeModules(ctx).create({
      ...{ singular: "Project", plural: "Projects", profileIds: [] },
    });
    const names = (await readDataModel(ctx)).map((module) => module.apiName);
    expect(names).toEqual(expect.arrayContaining(["Leads", "Events", "DealHistory", apiName]));
    expect(new Set(names).size).toBe(names.length);
    expect((await readDataModel(other.ctx)).map((module) => module.apiName)).not.toContain(apiName);

    const member = (await addAccessTestMember(ctx)).ctx;
    await expect(readDataModel(member)).rejects.toMatchObject({ code: "permission_denied" });
  });
});
