import { describe, expect, it } from "vitest";
import { buildAccessSnapshot, standardPermissions } from "../access";
import { createFixtureRecordService } from "../records/fixture";
import type { OrgContext } from "../tenancy/types";
import { addTestFields } from "./test-fields";

const ctx: OrgContext = {
  orgId: "added-fields-search",
  orgName: "Search",
  orgSlug: "search",
  userId: "rep",
  role: "admin",
};
const hiding = (...fields: string[]) =>
  buildAccessSnapshot({
    orgId: ctx.orgId,
    userId: ctx.userId,
    version: 1,
    profile: { id: "p", kind: "standard", permissions: standardPermissions() },
    fieldRows: fields.map((field) => ({ module: "Leads", field, access: "hidden" as const })),
    roles: [{ id: "r", name: "Sales", parentRoleId: null, shareWithPeers: false }],
    members: [{ userId: ctx.userId, roleId: "r", profileId: "p" }],
    groupMembers: [],
    defaults: [{ module: "Leads", level: "public_read_write_delete" }],
    rules: [],
  });

describe("searching the fields an organization added", () => {
  it("finds a record by them, but never by one the viewer may not see", async () => {
    await addTestFields(ctx, "Leads");
    const open = createFixtureRecordService(ctx);
    const { id } = await open.create("Leads", {
      Last_Name: "Yılmaz",
      Company: "Mep",
      Owner: ctx.userId,
      Note: "SECRET-7",
    });
    const found = async (service: ReturnType<typeof createFixtureRecordService>, search: string) =>
      (await service.list("Leads", { viewId: "all-leads", page: 1, perPage: 10, search })).records
        .length;
    const limited = createFixtureRecordService(ctx, { access: async () => hiding("Note") });
    expect(await found(open, "secret-7")).toBe(1);
    expect(await found(limited, "secret-7")).toBe(0);
    expect((await limited.getModule("Leads")).fields.map((field) => field.apiName)).not.toContain(
      "Note",
    );
    expect((await limited.get("Leads", id)).fields).not.toHaveProperty("Note");
  });
});
