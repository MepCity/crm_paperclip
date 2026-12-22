import { describe, expect, it } from "vitest";
import { createFixtureRecordService } from "./index";

const ctx = {
  orgId: "00000000-0000-4000-8000-0000000000c5",
  orgSlug: "view-sharing",
  orgName: "View sharing",
  userId: "owner-user",
  role: "admin" as const,
};

describe("view sharing subjects (P22 #5)", () => {
  const service = createFixtureRecordService(ctx, {
    listMemberIds: async () => ["owner-user", "rep-user"],
    listRoleIds: async () => ["role-manager"],
  });
  const view = (name: string, userIds: string[], roleIds: string[]) =>
    service.createView("Leads", {
      name,
      columns: ["Last_Name"],
      criteria: null,
      sort: null,
      sharing: { access: "selected", userIds, roleIds },
    });

  it("shares with members and roles of the organization", async () => {
    const shared = await view("Known", ["rep-user"], ["role-manager"]);
    expect(shared.details?.sharing).toEqual({
      access: "selected",
      userIds: ["rep-user"],
      roleIds: ["role-manager"],
    });
  });

  it("refuses a user or role id that does not belong to the organization", async () => {
    for (const [userIds, roleIds] of [
      [["somebody-else"], []],
      [[], ["role-of-another-org"]],
      [["rep-user"], ["role-of-another-org"]],
    ] as const)
      await expect(
        view(`Unknown ${userIds}${roleIds}`, [...userIds], [...roleIds]),
      ).rejects.toMatchObject({
        fieldErrorTexts: { sharing: [{ key: "viewSharingUnknown" }] },
      });
    const known = await view("To edit", ["rep-user"], []);
    await expect(
      service.updateView("Leads", known.id, {
        name: "To edit",
        columns: ["Last_Name"],
        sort: null,
        sharing: { access: "selected", userIds: ["ghost"], roleIds: [] },
      }),
    ).rejects.toMatchObject({ fieldErrorTexts: { sharing: [{ key: "viewSharingUnknown" }] } });
  });
});
