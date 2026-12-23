import { schema } from "@crm/db";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createAdminResetToken } from "../auth/admin-reset";
import { getDb } from "../database";
import {
  acceptInvitation,
  changeMemberRole,
  createInvitation,
  type OrgContext,
  removeMember,
  requireOrgContext,
} from "../tenancy";
import {
  addAccessTestMember,
  addTestMember,
  createTestOrganization,
  createTestUser,
} from "../testing";
import * as admin from "./admin";
import type { ProfilePermissions } from "./catalogue";
import { getAccessSnapshot } from "./context";

/** An organization with a person in the role Manager who may manage users and nothing else more. */
async function setup(edit: (permissions: ProfilePermissions) => void = () => {}) {
  const { ctx } = await createTestOrganization();
  const profiles = await admin.listProfiles(ctx);
  const roles = await admin.listRoles(ctx);
  const profile = (kind: string) => profiles.find((row) => row.kind === kind)?.id ?? "";
  const role = (name: string) => roles.find((row) => row.name === name)?.id ?? "";
  const clone = await admin.cloneProfile(ctx, {
    sourceProfileId: profile("standard"),
    name: "User manager",
  });
  const permissions = structuredClone(clone.permissions);
  permissions.admin.userManagement = true;
  edit(permissions);
  await admin.updateProfile(ctx, { profileId: clone.id, permissions });
  const below = await admin.createRole(ctx, { name: "Sales", parentRoleId: role("Manager") });
  const beside = await admin.createRole(ctx, { name: "Service", parentRoleId: role("CEO") });
  const delegate = await addAccessTestMember(ctx, { profile: clone.id });
  return {
    ctx,
    delegate,
    ids: {
      administrator: profile("administrator"),
      standard: profile("standard"),
      own: clone.id,
      ceo: role("CEO"),
      manager: role("Manager"),
      below: below.id,
      beside: beside.id,
    },
    permissions,
  };
}
const answer = (work: Promise<unknown>) =>
  work.then(
    () => "allowed",
    (error) => error.messageKey ?? error.code ?? String(error),
  );
const again = (who: { headers: Headers }, ctx: OrgContext) =>
  requireOrgContext(who.headers, ctx.orgSlug);
const accessOf = async (ctx: OrgContext, userId: string) => {
  const [row] = await getDb()
    .select()
    .from(schema.memberAccess)
    .where(
      and(
        eq(schema.memberAccess.organizationId, ctx.orgId),
        eq(schema.memberAccess.userId, userId),
      ),
    );
  return row;
};

describe("a user manager who is no administrator", () => {
  it("gives nobody the Administrator profile, on any way", async () => {
    const { ctx, delegate, ids } = await setup();
    const member = await addAccessTestMember(ctx, { role: "Sales" });
    const mine = delegate.ctx;
    for (const change of [
      () => admin.setMemberAccess(mine, { userId: member.user.id, profileId: ids.administrator }),
      () => changeMemberRole(mine, { userId: member.user.id, role: "admin" }),
      () => createInvitation(mine, { email: "a@example.test", role: "admin" }),
      () =>
        createInvitation(mine, {
          email: "a@example.test",
          role: "member",
          profileId: ids.administrator,
        }),
      () => admin.cloneProfile(mine, { sourceProfileId: ids.administrator, name: "Copy" }),
    ])
      expect(await answer(change())).toBe("rightsBeyondOwn");
    for (const change of [
      () => admin.setMemberAccess(mine, { userId: mine.userId, profileId: ids.administrator }),
      () => admin.setMemberAccess(mine, { userId: mine.userId, roleId: ids.below }),
      () => changeMemberRole(mine, { userId: mine.userId, role: "admin" }),
    ])
      expect(await answer(change())).toBe("ownAccessUnchangeable");
    expect((await accessOf(ctx, member.user.id))?.profileId).toBe(ids.standard);
    expect((await accessOf(ctx, mine.userId))?.profileId).toBe(ids.own);
    expect((await admin.listProfiles(ctx)).map(({ name }) => name)).not.toContain("Copy");
  });

  it("does the ordinary work below their own role", async () => {
    const { ctx, delegate, ids } = await setup();
    const mine = delegate.ctx;
    const invited = await createTestUser();
    const { token } = await createInvitation(mine, { email: invited.user.email, role: "member" });
    await acceptInvitation(invited.user, { token });
    // Without a choice an invitation of theirs leads to their own role, not to the top one.
    expect(await accessOf(ctx, invited.user.id)).toMatchObject({
      profileId: ids.standard,
      roleId: ids.manager,
    });
    const member = await addAccessTestMember(ctx, { role: "Sales" });
    await admin.setMemberAccess(mine, { userId: member.user.id, profileId: ids.own });
    const role = await admin.createRole(mine, { name: "Interns", parentRoleId: ids.below });
    await admin.updateRole(mine, { roleId: role.id, shareWithPeers: true });
    await admin.setMemberAccess(mine, { userId: member.user.id, roleId: role.id });
    await admin.deleteRole(mine, { roleId: role.id, transferRoleId: ids.below });
    await admin.createSharingRule(mine, {
      module: "Leads",
      name: "Below",
      sourceKind: "role",
      sourceId: ids.below,
      targetKind: "role",
      targetId: ids.manager,
      level: "read_write",
    });
    const copy = await admin.cloneProfile(mine, { sourceProfileId: ids.own, name: "Copy" });
    await admin.deleteProfile(mine, { profileId: copy.id });
    await removeMember(mine, { userId: member.user.id });
    expect(await accessOf(ctx, member.user.id)).toBeUndefined();
  });

  it("neither raises profiles nor changes those with more rights", async () => {
    const { ctx, delegate, ids, permissions } = await setup((own) => {
      own.modules.Deals.delete = false;
      own.exportModules = own.exportModules.filter((module) => module !== "Contacts");
    });
    const mine = delegate.ctx;
    for (const edit of [
      (next: ProfilePermissions) => (next.admin.moduleCustomization = true),
      (next: ProfilePermissions) => next.admin.viewAllRecords.push("Leads"),
      (next: ProfilePermissions) => (next.modules.Deals.delete = true),
      (next: ProfilePermissions) => next.exportModules.push("Contacts"),
    ]) {
      const next = structuredClone(permissions);
      edit(next);
      expect(
        await answer(admin.updateProfile(mine, { profileId: ids.own, permissions: next })),
      ).toBe("rightsBeyondOwn");
    }
    // Standard may delete deals here, which the user manager may not.
    expect(await answer(admin.updateProfile(mine, { profileId: ids.standard, permissions }))).toBe(
      "profileHasMoreRights",
    );
    expect(await answer(createInvitation(mine, { email: "a@example.test", role: "member" }))).toBe(
      "rightsBeyondOwn",
    );
    const less = structuredClone(permissions);
    less.modules.Leads.delete = false;
    expect(await answer(admin.updateProfile(mine, { profileId: ids.own, permissions: less }))).toBe(
      "allowed",
    );
    expect(
      (await getAccessSnapshot(await again(delegate, ctx))).permissions.modules.Leads.delete,
    ).toBe(false);
  });

  it("opens no field that is closed to them", async () => {
    const { ctx, delegate, ids } = await setup();
    const close = (profileId: string, access: "hidden" | "read_only") =>
      admin.putFieldPermissions(ctx, {
        profileId,
        module: "Leads",
        fields: [{ field: "Annual_Revenue", access }],
      });
    await close(ids.own, "read_only");
    const other = await admin.cloneProfile(ctx, { sourceProfileId: ids.own, name: "Other" });
    await close(other.id, "hidden");
    const put = (profileId: string, fields: { field: string; access: "read_only" }[]) =>
      answer(admin.putFieldPermissions(delegate.ctx, { profileId, module: "Leads", fields }));
    expect(await put(ids.own, [])).toBe("rightsBeyondOwn");
    expect(await put(other.id, [])).toBe("rightsBeyondOwn");
    expect(await put(other.id, [{ field: "Annual_Revenue", access: "read_only" }])).toBe("allowed");
    expect(await put(ids.standard, [])).toBe("profileHasMoreRights");
  });

  it("uses only their own role and the roles below it", async () => {
    const { ctx, delegate, ids } = await setup();
    const mine = delegate.ctx;
    const member = await addAccessTestMember(ctx, { role: "Sales" });
    for (const roleId of [ids.ceo, ids.beside]) {
      expect(await answer(admin.setMemberAccess(mine, { userId: member.user.id, roleId }))).toBe(
        "roleOutsideOwn",
      );
      expect(
        await answer(createInvitation(mine, { email: "a@example.test", role: "member", roleId })),
      ).toBe("roleOutsideOwn");
      expect(await answer(admin.createRole(mine, { name: "New", parentRoleId: roleId }))).toBe(
        "roleOutsideOwn",
      );
      expect(
        await answer(admin.updateRole(mine, { roleId: ids.below, parentRoleId: roleId })),
      ).toBe("roleOutsideOwn");
      expect(
        await answer(admin.deleteRole(mine, { roleId: ids.below, transferRoleId: roleId })),
      ).toBe("roleOutsideOwn");
    }
    // Pulling another branch below one's own, or sharing with one's own peers, opens records.
    for (const change of [
      { roleId: ids.beside, parentRoleId: ids.manager },
      { roleId: ids.manager, shareWithPeers: true },
    ])
      expect(await answer(admin.updateRole(mine, change))).toBe("roleOutsideOwn");
  });

  it("opens no records to anybody that they do not reach themselves", async () => {
    const { ctx, delegate, ids } = await setup();
    const mine = delegate.ctx;
    const peer = await addAccessTestMember(ctx);
    const outsider = await addAccessTestMember(ctx, { role: "Service" });
    const rule = {
      module: "Leads",
      name: "Theirs",
      sourceKind: "role" as const,
      sourceId: ids.beside,
      targetKind: "role" as const,
      targetId: ids.manager,
      level: "read" as const,
    };
    expect(await answer(admin.createSharingRule(mine, rule))).toBe("rightsBeyondOwn");
    expect(
      await answer(
        admin.putModuleDefaults(mine, { defaults: [{ module: "Leads", level: "public_read" }] }),
      ),
    ).toBe("rightsBeyondOwn");
    // Below oneself the person's records would open up.
    expect(
      await answer(admin.setMemberAccess(mine, { userId: peer.user.id, roleId: ids.below })),
    ).toBe("rightsBeyondOwn");

    // A group that an administrator gave access to.
    const group = await admin.createGroup(ctx, { name: "Readers" });
    await admin.createSharingRule(ctx, { ...rule, targetKind: "group", targetId: group.id });
    const join = (id: string) =>
      answer(admin.updateGroup(mine, { groupId: group.id, members: [{ kind: "user", id }] }));
    expect(await join(mine.userId)).toBe("rightsBeyondOwn");
    expect(await join(peer.user.id)).toBe("rightsBeyondOwn");
    expect(await join(outsider.user.id)).toBe("allowed");
  });

  it("changes nobody with more rights or a role outside theirs", async () => {
    const { ctx, delegate, ids } = await setup();
    const mine = delegate.ctx;
    const administrator = await addAccessTestMember(ctx, { profile: "administrator" });
    const top = await addAccessTestMember(ctx, { role: "CEO" });
    const beside = await addAccessTestMember(ctx, { role: "Service" });
    for (const { user } of [administrator, top, beside]) {
      const userId = user.id;
      for (const change of [
        () => admin.setMemberAccess(mine, { userId, profileId: ids.own }),
        () => removeMember(mine, { userId }),
      ])
        expect(await answer(change())).toBe("personHasMoreRights");
      expect(await answer(createAdminResetToken(mine, { userId }))).toBe("passwordResetHigher");
    }
    expect(
      await answer(changeMemberRole(mine, { userId: administrator.user.id, role: "member" })),
    ).toBe("personHasMoreRights");
    expect(await answer(removeMember(mine, { userId: ctx.userId }))).toBe("ownerUnchangeable");
    const grantable = await admin.getGrantableAccess(mine);
    expect(grantable?.profileIds.sort()).toEqual([ids.standard, ids.own].sort());
    expect(grantable?.roleIds.sort()).toEqual([ids.manager, ids.below].sort());
    expect(grantable?.userIds).toEqual([]);
    expect(await admin.getGrantableAccess(ctx)).toBeNull();
  });
});

describe("an invitation", () => {
  it("dies with the rights of whoever wrote it", async () => {
    const { ctx, ids } = await setup();
    const leaving = await addTestMember(ctx, "admin");
    const second = await createTestUser();
    const { token } = await createInvitation(leaving.ctx, {
      email: second.user.email,
      role: "admin",
    });
    await admin.setMemberAccess(ctx, { userId: leaving.user.id, profileId: ids.own });
    expect(await answer(acceptInvitation(second.user, { token }))).toBe("invitationInviterLost");
    await removeMember(ctx, { userId: leaving.user.id });
    expect(await answer(acceptInvitation(second.user, { token }))).toBe("invitationInviterLost");
    const renewed = await createInvitation(ctx, { email: second.user.email, role: "admin" });
    expect(await answer(acceptInvitation(second.user, renewed))).toBe("allowed");
  });

  it("cannot be raised through its profile while nobody has joined", async () => {
    const { ctx, delegate, ids } = await setup();
    const mine = delegate.ctx;
    const copy = await admin.cloneProfile(mine, { sourceProfileId: ids.own, name: "Copy" });
    await createInvitation(mine, {
      email: "later@example.test",
      role: "member",
      profileId: copy.id,
    });
    const next = structuredClone(copy.permissions);
    next.admin.dataManagement = true;
    expect(await answer(admin.updateProfile(mine, { profileId: copy.id, permissions: next }))).toBe(
      "rightsBeyondOwn",
    );
    expect(await answer(admin.updateProfile(ctx, { profileId: copy.id, permissions: next }))).toBe(
      "allowed",
    );
  });
});

describe("the last administrator", () => {
  it("stays, also when two demote each other at the same time", async () => {
    const { ctx, ids } = await setup();
    const other = await addTestMember(ctx, "admin");
    // Organizations stored before owners existed have none: only the count protects them.
    await getDb()
      .update(schema.organizations)
      .set({ ownerUserId: null })
      .where(eq(schema.organizations.id, ctx.orgId));
    const demote = (by: OrgContext, userId: string) =>
      answer(admin.setMemberAccess(by, { userId, profileId: ids.standard }));
    const answers = await Promise.all([demote(ctx, other.user.id), demote(other.ctx, ctx.userId)]);
    expect(answers.sort()).toEqual(["allowed", "forbidden"]);
    const kept = (
      await admin.listMemberAccess(
        (await accessOf(ctx, ctx.userId))?.profileId === ids.administrator ? ctx : other.ctx,
      )
    ).find(({ profileId }) => profileId === ids.administrator);
    const last = kept?.userId === ctx.userId ? ctx : other.ctx;
    expect(await demote(last, last.userId)).toBe("lastAdministrator");
    expect(await answer(removeMember(last, { userId: last.userId }))).toBe("lastAdministrator");
    expect(await answer(changeMemberRole(last, { userId: last.userId, role: "member" }))).toBe(
      "lastAdministrator",
    );
  });
});
