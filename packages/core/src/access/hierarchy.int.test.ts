import { schema } from "@crm/db";
import { and, eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { accessApproverDirectory } from "../approvals/directory";
import { createAdminResetToken } from "../auth/admin-reset";
import { getDb } from "../database";
import { rulesInTransaction } from "../security/effective";
import { saveSecurityPolicy } from "../security/policies";
import { type OrgContext, removeMember, requireOrgContext, withOrg } from "../tenancy";
import { addAccessTestMember, createTestOrganization } from "../testing";
import {
  cloneProfile,
  createGroup,
  createRole,
  createSharingRule,
  getGrantableAccess,
  getHierarchyPreference,
  listMemberAccess,
  listProfiles,
  listRoles,
  previewHierarchy,
  putModuleDefaults,
  saveHierarchy,
  setMemberAccess,
  updateProfile,
} from "./admin";
import { getAccessSnapshot } from "./context";
import { recordLevel } from "./evaluate";
import type { HierarchySettings } from "./hierarchy";

const REPORTING = { kind: "reporting", unmanaged: "administrators" } as const;
const SUPERIORS = { kind: "reporting", unmanaged: "superiors" } as const;
const ROLES = { kind: "roles", unmanaged: "administrators" } as const;

const choose = async (ctx: OrgContext, input: HierarchySettings) =>
  saveHierarchy(ctx, input, (await previewHierarchy(ctx, input)).version);
const answer = (work: Promise<unknown>) =>
  work.then(
    () => "allowed",
    (error) =>
      Object.values(error.fieldErrorTexts ?? {}).flat().length
        ? "refused"
        : (error.messageKey ?? error.code),
  );
const managers = async (ctx: OrgContext) =>
  new Map((await listMemberAccess(ctx)).map((row) => [row.userId, row.reportsTo]));

/** By roles boss is over one and two; by managers two is over one, and side over two. */
async function setup() {
  const { ctx, admin } = await createTestOrganization();
  const manager = (await listRoles(ctx)).find(({ name }) => name === "Manager")?.id ?? "";
  const rep = (await createRole(ctx, { name: "Rep", parentRoleId: manager })).id;
  const person = (role: string, profile?: string) =>
    addAccessTestMember(ctx, { role, ...(profile ? { profile } : {}) });
  const people = {
    boss: await person("Manager"),
    side: await person("Manager"),
    one: await person("Rep"),
    two: await person("Rep"),
  };
  const id = (name: keyof typeof people) => people[name].ctx.userId;
  const reports = (who: string, to: string | null, by = ctx) =>
    setMemberAccess(by, { userId: who, reportsTo: to });
  await reports(id("one"), id("two"));
  await reports(id("two"), id("side"));
  const below = async (name: keyof typeof people) => {
    const fresh = await requireOrgContext(people[name].headers, ctx.orgSlug);
    return [...(await getAccessSnapshot(fresh)).subordinateUserIds].sort();
  };
  return { ctx, admin, people, id, reports, below, manager, rep };
}

describe("the preference", () => {
  it("is the role hierarchy at first and changes for everybody at once", async () => {
    const { ctx, id, below } = await setup();
    expect(await getHierarchyPreference(ctx)).toEqual({
      ...ROLES,
      updatedBy: null,
      updatedAt: null,
    });
    expect(await below("boss")).toEqual([id("one"), id("two")].sort());
    expect(await below("side")).toEqual([id("one"), id("two")].sort());
    expect(await below("two")).toEqual([]);
    await choose(ctx, REPORTING);
    expect(await getHierarchyPreference(ctx)).toMatchObject({
      ...REPORTING,
      updatedBy: ctx.userId,
    });
    expect(await below("boss")).toEqual([]);
    expect(await below("side")).toEqual([id("one"), id("two")].sort());
    expect(await below("two")).toEqual([id("one")]);
    await choose(ctx, ROLES);
    expect(await below("boss")).toEqual([id("one"), id("two")].sort());
    expect((await managers(ctx)).get(id("one"))).toBe(id("two"));
  });

  it("tells beforehand who sees more or less, and refuses what nobody has seen", async () => {
    const { ctx, id, reports, rep } = await setup();
    await createGroup(ctx, {
      name: "Reps",
      members: [{ kind: "role_and_subordinates", id: rep }],
    });
    const effect = await previewHierarchy(ctx, REPORTING);
    const changed = Object.fromEntries(effect.changed.map((row) => [row.userId, row]));
    expect(Object.keys(changed).sort()).toEqual([id("boss"), id("two")].sort());
    expect(changed[id("boss")]).toMatchObject({ before: 2, after: 0, lost: 2 });
    expect(changed[id("two")]).toMatchObject({ before: 0, after: 1, lost: 0 });
    expect(effect.unmanaged.map(({ userId }) => userId).sort()).toEqual(
      [id("boss"), id("side")].sort(),
    );
    expect(effect.named).toBe(1);
    await reports(id("boss"), id("side"));
    expect(await answer(saveHierarchy(ctx, REPORTING, effect.version))).toBe("hierarchyChanged");
    expect((await getHierarchyPreference(ctx)).kind).toBe("roles");
  });

  it("is for administrators", async () => {
    const { people, ctx } = await setup();
    const member = people.boss.ctx;
    expect(await answer(getHierarchyPreference(member))).toBe("forbidden");
    expect(await answer(previewHierarchy(member, REPORTING))).not.toBe("allowed");
    expect(await answer(saveHierarchy(member, REPORTING, 1))).not.toBe("allowed");
    expect((await getHierarchyPreference(ctx)).kind).toBe("roles");
  });
});

describe("managers", () => {
  it("never form a circle and are members", async () => {
    const { ctx, id, reports } = await setup();
    const other = await createTestOrganization();
    const refused = async (work: Promise<unknown>) =>
      expect(work).rejects.toMatchObject({ code: "validation" });
    await refused(reports(id("side"), id("one")));
    await refused(reports(id("one"), id("one")));
    await refused(reports(id("one"), other.ctx.userId));
    // Two at once that would only together close the circle: the second one is refused.
    const results = await Promise.all([
      answer(reports(id("boss"), id("side"))),
      answer(reports(id("side"), id("boss"))),
    ]);
    expect(results.filter((result) => result === "allowed")).toHaveLength(1);
    expect((await managers(ctx)).get(id("one"))).toBe(id("two"));
  });

  it("can be set for the owner, whose profile and role stay fixed", async () => {
    const { ctx, id, reports } = await setup();
    await reports(ctx.userId, id("boss"));
    expect((await managers(ctx)).get(ctx.userId)).toBe(id("boss"));
    expect(
      await answer(
        setMemberAccess(ctx, { userId: ctx.userId, reportsTo: null, roleId: ctx.orgId }),
      ),
    ).toBe("ownerUnchangeable");
  });

  it("are handed out by a delegate only within the delegate's own reach", async () => {
    const { ctx, id, people, reports } = await setup();
    const standard = (await listProfiles(ctx)).find(({ kind }) => kind === "standard")?.id ?? "";
    const { id: profileId, permissions } = await cloneProfile(ctx, {
      sourceProfileId: standard,
      name: "User manager",
    });
    permissions.admin.userManagement = true;
    await updateProfile(ctx, { profileId, permissions });
    await setMemberAccess(ctx, { userId: id("side"), profileId });
    const delegate = async () => requireOrgContext(people.side.headers, ctx.orgSlug);
    // While roles decide nothing would show what the line gives later.
    expect(await answer(reports(id("one"), id("side"), await delegate()))).toBe("forbidden");
    await choose(ctx, REPORTING);
    expect(await answer(reports(id("one"), id("side"), await delegate()))).toBe("allowed");
    // Somebody else's people, and oneself.
    expect(await answer(reports(id("boss"), id("side"), await delegate()))).toBe(
      "managerOutsideOwn",
    );
    expect(await answer(reports(id("side"), null, await delegate()))).toBe("ownAccessUnchangeable");
    // Nor may they hand their people to somebody they do not lead, now or when one leaves.
    expect(await answer(reports(id("one"), id("boss"), await delegate()))).toBe(
      "managerOutsideOwn",
    );
    expect(await answer(reports(id("one"), id("two"), await delegate()))).toBe("allowed");
    const leave = async (reportsTo: string) =>
      answer(removeMember(await delegate(), { userId: id("two"), reportsTo }));
    expect(await leave(id("boss"))).toBe("managerOutsideOwn");
    expect(await leave(id("side"))).toBe("allowed");
    expect((await managers(ctx)).get(id("one"))).toBe(id("side"));
  });

  it("are not changed from below by a user manager with a higher role", async () => {
    const { ctx, id, people, reports } = await setup();
    const standard = (await listProfiles(ctx)).find(({ kind }) => kind === "standard")?.id ?? "";
    const { id: profileId, permissions } = await cloneProfile(ctx, {
      sourceProfileId: standard,
      name: "User manager",
    });
    permissions.admin.userManagement = true;
    await updateProfile(ctx, { profileId, permissions });
    await setMemberAccess(ctx, { userId: id("boss"), profileId });
    const delegate = async () => requireOrgContext(people.boss.headers, ctx.orgSlug);
    const may = async (who: keyof typeof people) => {
      const by = await delegate();
      return [
        await answer(createAdminResetToken(by, { userId: id(who) })),
        (await getGrantableAccess(by))?.userIds.includes(id(who)),
      ];
    };
    // By roles everybody below is within reach.
    expect(await may("two")).toEqual(["allowed", true]);
    // two leads one, and boss reports to two, whose role is the lower one.
    await reports(id("boss"), id("two"));
    await choose(ctx, REPORTING);
    expect(await may("two")).toEqual(["passwordResetHigher", false]);
    expect(await answer(setMemberAccess(await delegate(), { userId: id("two"), profileId }))).toBe(
      "personHasMoreRights",
    );
    expect(await answer(removeMember(await delegate(), { userId: id("two") }))).toBe(
      "personHasMoreRights",
    );
    // Somebody who leads nobody sees nothing that the delegate could take over.
    expect(await may("one")).toEqual(["allowed", true]);
    // The own people stay within reach with everybody below them.
    await reports(id("boss"), null);
    await reports(id("two"), id("boss"));
    expect(await may("two")).toEqual(["allowed", true]);
  });

  it("leave their people to somebody, or to nobody", async () => {
    const { ctx, id } = await setup();
    await choose(ctx, REPORTING);
    await removeMember(ctx, { userId: id("two"), reportsTo: id("side") });
    expect((await managers(ctx)).get(id("one"))).toBe(id("side"));
    await expect(
      removeMember(ctx, { userId: id("side"), reportsTo: id("side") }),
    ).rejects.toMatchObject({ code: "validation" });
    await removeMember(ctx, { userId: id("side") });
    expect((await managers(ctx)).get(id("one"))).toBeNull();
    // An account that is deleted takes the same way out in the database.
    const boss = id("boss");
    await setMemberAccess(ctx, { userId: id("one"), reportsTo: boss });
    await withOrg(ctx, (tx) =>
      tx
        .delete(schema.memberAccess)
        .where(
          and(
            eq(schema.memberAccess.organizationId, ctx.orgId),
            eq(schema.memberAccess.userId, boss),
          ),
        ),
    );
    expect((await managers(ctx)).get(id("one"))).toBeNull();
  });
});

describe("everything else that asks who is below", () => {
  it("follows the hierarchy in sharing rules and groups", async () => {
    const { ctx, id, people, rep } = await setup();
    await putModuleDefaults(ctx, { Leads: "private" } as never).catch(() => undefined);
    const readers = await createGroup(ctx, {
      name: "Reps",
      members: [{ kind: "role_and_subordinates", id: rep }],
    });
    // "Manager and those below" reads what the administrator's role owns.
    const top = (await listRoles(ctx)).find(({ parentRoleId }) => !parentRoleId)?.id ?? "";
    const manager = (await listRoles(ctx)).find(({ name }) => name === "Manager")?.id ?? "";
    await createSharingRule(ctx, {
      ...{ module: "Leads", name: "Down", sourceKind: "role", sourceId: top },
      ...{ targetKind: "role_and_subordinates", targetId: manager, level: "read" },
    });
    await createSharingRule(ctx, {
      ...{ module: "Leads", name: "Across", sourceKind: "group", sourceId: readers.id },
      ...{ targetKind: "role", targetId: manager, level: "read" },
    });
    await setMemberAccess(ctx, { userId: id("two"), reportsTo: null });
    const level = async (who: keyof typeof people, owner: string) =>
      recordLevel(
        await getAccessSnapshot(await requireOrgContext(people[who].headers, ctx.orgSlug)),
        "Leads",
        owner,
      );
    expect(await level("one", ctx.userId)).toBe("read");
    await choose(ctx, REPORTING);
    // Nobody in the role Manager is over one any more.
    expect(await level("one", ctx.userId)).toBe("none");
    expect(await level("boss", ctx.userId)).toBe("read");
    expect(await level("boss", id("one"))).toBe("read");
    await setMemberAccess(ctx, { userId: id("two"), reportsTo: id("boss") });
    expect(await level("one", ctx.userId)).toBe("read");
  });

  it("follows it in approvals", async () => {
    const { ctx, id } = await setup();
    const asked = (owner: string) =>
      withOrg(ctx, (tx) => accessApproverDirectory.ownerManagers(tx, ctx.orgId, owner));
    expect((await asked(id("one"))).sort()).toEqual([id("boss"), id("side")].sort());
    await choose(ctx, REPORTING);
    expect(await asked(id("one"))).toEqual([id("two")]);
    expect(await asked(id("two"))).toEqual([id("side")]);
    expect(await asked(id("boss"))).toEqual([ctx.userId]);
    expect(await asked(ctx.userId)).toEqual([]);
    await setMemberAccess(ctx, { userId: id("two"), reportsTo: null });
    await choose(ctx, SUPERIORS);
    expect((await asked(id("two"))).sort()).toEqual([id("boss"), id("side")].sort());
  });

  it("follows it in security policies", async () => {
    const { ctx, id, manager } = await setup();
    await saveSecurityPolicy(
      ctx,
      null,
      {
        name: "Managers",
        assignees: [{ kind: "role_and_subordinates", id: manager }],
        rules: { session: { maxDays: 5 } },
      },
      "127.0.0.1",
    );
    await setMemberAccess(ctx, { userId: id("two"), reportsTo: null });
    const covered = (userId: string) =>
      withOrg(ctx, async (tx) =>
        JSON.stringify(await rulesInTransaction(tx, ctx.orgId, userId)).includes('"maxDays":5'),
      );
    expect(await covered(id("one"))).toBe(true);
    await choose(ctx, REPORTING);
    expect(await covered(id("one"))).toBe(false);
    expect(await covered(id("boss"))).toBe(true);
  });
});

it("refuses a hierarchy the database does not know", async () => {
  const { ctx } = await createTestOrganization();
  await expect(
    getDb().execute(
      sql`UPDATE organizations SET people_hierarchy = 'x' WHERE id = ${ctx.orgId}::uuid`,
    ),
  ).rejects.toThrow();
});
