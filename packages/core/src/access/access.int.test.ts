import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { schema, sql } from "@crm/db";
import { defaultMigrationsDir } from "@crm/db/migrate";
import { and, eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb } from "../database";
import { type DocumentDeps, DocumentStore } from "../documents/service";
import { ConflictError, ForbiddenError, ValidationError } from "../errors";
import {
  acceptInvitation,
  changeMemberRole,
  createInvitation,
  listMembers,
  listOrganizationsForUser,
  requireOrgContext,
  withOrg,
} from "../tenancy";
import {
  addAccessTestMember,
  createStandardManagerUser,
  createTestOrganization,
  createTestUser,
} from "../testing";
import * as admin from "./admin";
import { OWNED_MODULES } from "./catalogue";
import { currentAccessSnapshot, getAccessSnapshot } from "./context";
import { canOnRecord } from "./evaluate";
import { ROLE_COLUMNS } from "./role-usage";

const first = async <T>(p: Promise<T[]>): Promise<T> => {
  const [row] = await p;
  if (!row) throw new Error("expected a row");
  return row;
};

async function setup() {
  const { org, ctx, admin: owner } = await createTestOrganization();
  const profiles = await admin.listProfiles(ctx);
  const roles = await admin.listRoles(ctx);
  const byName = (list: { name: string; id: string }[], n: string) => {
    const hit = list.find((x) => x.name === n);
    if (!hit) throw new Error(n);
    return hit.id;
  };
  return {
    org,
    ctx,
    owner,
    administratorId: byName(profiles, "Administrator"),
    standardId: byName(profiles, "Standard"),
    ceoId: byName(roles, "CEO"),
    managerId: byName(roles, "Manager"),
  };
}

const version = async (orgId: string) =>
  (
    await first(
      getDb()
        .select({ v: schema.accessVersions.version })
        .from(schema.accessVersions)
        .where(eq(schema.accessVersions.organizationId, orgId)),
    )
  ).v;

describe("organisation seeding", () => {
  it("seeds profiles, roles, defaults, owner and version 1; creator is Administrator in CEO", async () => {
    const s = await setup();
    expect((await admin.listProfiles(s.ctx)).map((p) => [p.name, p.kind, p.memberCount])).toEqual([
      ["Administrator", "administrator", 1],
      ["Standard", "standard", 0],
    ]);
    const roles = await admin.listRoles(s.ctx);
    expect(roles.map((r) => [r.name, r.parentRoleId === null])).toEqual([
      ["CEO", true],
      ["Manager", false],
    ]);
    const defaults = await admin.getModuleDefaults(s.ctx);
    expect(defaults).toHaveLength(OWNED_MODULES.length);
    expect(defaults.find((d) => d.module === "Products")?.level).toBe("public_read");
    expect(defaults.find((d) => d.module === "Leads")?.level).toBe("private");
    const [org] = await getDb()
      .select({ owner: schema.organizations.ownerUserId })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, s.org.id));
    expect(org?.owner).toBe(s.ctx.userId);
    expect(await version(s.org.id)).toBe(1);
    expect(s.ctx.accessVersion).toBe(1);
    const snapshot = await getAccessSnapshot(s.ctx);
    expect(snapshot.profileKind).toBe("administrator");
    expect(canOnRecord(snapshot, "Leads", "delete", "someone-else")).toBe(true);
  });

  it("legacy invited members get Standard in the root role unless a profile/role is chosen", async () => {
    const s = await setup();
    const legacy = createTestUser();
    const user = (await legacy).user;
    const { token } = await createInvitation(s.ctx, { email: user.email, role: "member" });
    await acceptInvitation(user, { token });
    const ctx = await requireOrgContext((await legacy).headers, s.ctx.orgSlug);
    const snap = await getAccessSnapshot(ctx);
    expect([snap.profileKind, snap.roleId]).toEqual(["standard", s.ceoId]);

    const picked = await createTestUser();
    const { token: t2 } = await createInvitation(s.ctx, {
      email: picked.user.email,
      role: "member",
      profileId: s.administratorId,
      roleId: s.managerId,
    });
    await acceptInvitation(picked.user, { token: t2 });
    const snap2 = await getAccessSnapshot(await requireOrgContext(picked.headers, s.ctx.orgSlug));
    expect([snap2.profileKind, snap2.roleId]).toEqual(["administrator", s.managerId]);
    await expect(
      createInvitation(s.ctx, {
        email: "x@example.test",
        role: "member",
        profileId: crypto.randomUUID(),
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("the e2e fixture user is Standard in Manager and cannot manage access", async () => {
    const s = await setup();
    const fixture = await createStandardManagerUser(s.ctx.orgSlug);
    expect(fixture.email).toContain("@");
    const member = await addAccessTestMember(s.ctx);
    const snap = await getAccessSnapshot(member.ctx);
    expect([snap.profileKind, snap.roleId]).toEqual(["standard", s.managerId]);
    await expect(admin.listProfiles(member.ctx)).rejects.toMatchObject({
      code: "permission_denied",
    });
    await expect(admin.createGroup(member.ctx, { name: "x" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    // A custom profile granting userManagement opens the gate.
    const clone = await admin.cloneProfile(s.ctx, {
      sourceProfileId: s.standardId,
      name: "Delegate",
    });
    const perms = {
      ...clone.permissions,
      admin: { ...clone.permissions.admin, userManagement: true },
    };
    await admin.updateProfile(s.ctx, { profileId: clone.id, permissions: perms });
    await admin.setMemberAccess(s.ctx, { userId: member.user.id, profileId: clone.id });
    // A request keeps the rights it began with; long work asks for those of now.
    expect((await getAccessSnapshot(member.ctx)).profileId).toBe(s.standardId);
    expect((await currentAccessSnapshot(member.ctx)).profileId).toBe(clone.id);
    const refreshed = await requireOrgContext(member.headers, s.ctx.orgSlug);
    await expect(admin.listProfiles(refreshed)).resolves.toHaveLength(3);
  });
});

describe("versioning and caching", () => {
  it("every admin write bumps the version in the same transaction, reads do not", async () => {
    const s = await setup();
    await admin.listProfiles(s.ctx);
    expect(await version(s.org.id)).toBe(1);
    await admin.cloneProfile(s.ctx, { sourceProfileId: s.standardId, name: "Sales" });
    expect(await version(s.org.id)).toBe(2);
    await admin.createGroup(s.ctx, { name: "G" });
    expect(await version(s.org.id)).toBe(3);
    // A failed write rolls the bump back.
    await expect(admin.createGroup(s.ctx, { name: "G" })).rejects.toBeInstanceOf(ValidationError);
    expect(await version(s.org.id)).toBe(3);
  });

  it("a new request after a write sees a new version and a new snapshot", async () => {
    const s = await setup();
    const member = await addAccessTestMember(s.ctx);
    const before = await getAccessSnapshot(member.ctx);
    const clone = await admin.cloneProfile(s.ctx, {
      sourceProfileId: s.standardId,
      name: "NoLeads",
    });
    const perms = structuredClone(clone.permissions);
    perms.modules.Leads.view = false;
    await admin.updateProfile(s.ctx, { profileId: clone.id, permissions: perms });
    await admin.setMemberAccess(s.ctx, { userId: member.user.id, profileId: clone.id });
    const ctx = await requireOrgContext(member.headers, s.ctx.orgSlug);
    expect(ctx.accessVersion).toBeGreaterThan(before.version);
    const after = await getAccessSnapshot(ctx);
    expect(after.permissions.modules.Leads.view).toBe(false);
    // Same version: cache hit returns the identical object.
    expect(await getAccessSnapshot(ctx)).toBe(after);
  });
});

describe("profiles", () => {
  it("clones, edits custom profiles, protects system profiles, deletes with replacement", async () => {
    const s = await setup();
    const clone = await admin.cloneProfile(s.ctx, {
      sourceProfileId: s.administratorId,
      name: "Ops",
      description: "d",
    });
    expect(clone.kind).toBe("custom");
    await expect(
      admin.cloneProfile(s.ctx, { sourceProfileId: s.standardId, name: "ops" }),
    ).rejects.toMatchObject({ fieldErrors: { name: expect.any(Array) } });
    await expect(
      admin.updateProfile(s.ctx, { profileId: s.administratorId, name: "X" }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      admin.updateProfile(s.ctx, { profileId: s.standardId, name: "X" }),
    ).rejects.toBeInstanceOf(ConflictError);

    // Standard: modules/features editable, admin section is not.
    const std = await admin.getProfile(s.ctx, s.standardId);
    const ok = structuredClone(std.permissions);
    ok.modules.Deals.delete = false;
    await expect(
      admin.updateProfile(s.ctx, { profileId: s.standardId, permissions: ok }),
    ).resolves.toBeTruthy();
    const bad = structuredClone(std.permissions);
    bad.admin.userManagement = true;
    await expect(
      admin.updateProfile(s.ctx, { profileId: s.standardId, permissions: bad }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      admin.updateProfile(s.ctx, {
        profileId: clone.id,
        permissions: { ...clone.permissions, extra: 1 },
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    await expect(admin.deleteProfile(s.ctx, { profileId: s.standardId })).rejects.toBeInstanceOf(
      ConflictError,
    );
    const member = await addAccessTestMember(s.ctx, { profile: clone.id });
    await expect(admin.deleteProfile(s.ctx, { profileId: clone.id })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await admin.deleteProfile(s.ctx, { profileId: clone.id, replacementProfileId: s.standardId });
    const snap = await getAccessSnapshot(await requireOrgContext(member.headers, s.ctx.orgSlug));
    expect(snap.profileKind).toBe("standard");
    const [row] = await getDb()
      .select({ role: schema.memberships.role })
      .from(schema.memberships)
      .where(eq(schema.memberships.userId, member.user.id));
    expect(row?.role).toBe("member");
  });

  it("gives the members and invitations of a deleted profile the role of the new one", async () => {
    const s = await setup();
    const clone = await admin.cloneProfile(s.ctx, {
      sourceProfileId: s.standardId,
      name: "Promoted",
    });
    const moved = await addAccessTestMember(s.ctx, { profile: clone.id });
    const other = await addAccessTestMember(s.ctx);
    const guest = await createTestUser();
    const { token } = await createInvitation(s.ctx, {
      email: guest.user.email,
      role: "member",
      profileId: clone.id,
    });
    await admin.deleteProfile(s.ctx, {
      profileId: clone.id,
      replacementProfileId: s.administratorId,
    });
    const ctx = await requireOrgContext(moved.headers, s.ctx.orgSlug);
    expect((await getAccessSnapshot(ctx)).profileKind).toBe("administrator");
    expect(ctx.role).toBe("admin");
    expect((await requireOrgContext(other.headers, s.ctx.orgSlug)).role).toBe("member");
    await acceptInvitation(guest.user, { token });
    const joined = await requireOrgContext(guest.headers, s.ctx.orgSlug);
    expect([joined.role, (await getAccessSnapshot(joined)).profileKind]).toEqual([
      "admin",
      "administrator",
    ]);
    // Taking the role back takes the profile back as well.
    await changeMemberRole(s.ctx, { userId: moved.user.id, role: "member" });
    const after = await requireOrgContext(moved.headers, s.ctx.orgSlug);
    expect((await getAccessSnapshot(after)).profileKind).toBe("standard");
  });

  it("shows and changes what a member can do, also where role and profile disagree", async () => {
    const s = await setup();
    const { user, headers } = await addAccessTestMember(s.ctx);
    // An earlier version moved the members of a deleted profile without their role.
    const broken = () =>
      withOrg(s.ctx, async (tx) => {
        await tx
          .update(schema.memberAccess)
          .set({ profileId: s.administratorId })
          .where(eq(schema.memberAccess.userId, user.id));
        await tx
          .update(schema.memberships)
          .set({ role: "member" })
          .where(
            and(
              eq(schema.memberships.organizationId, s.ctx.orgId),
              eq(schema.memberships.userId, user.id),
            ),
          );
      });
    const state = async () => {
      const ctx = await requireOrgContext(headers, s.ctx.orgSlug);
      return [ctx.role, (await getAccessSnapshot(ctx)).profileKind];
    };
    await broken();
    await changeMemberRole(s.ctx, { userId: user.id, role: "member" });
    expect(await state()).toEqual(["member", "standard"]);

    await broken();
    await changeMemberRole(s.ctx, { userId: user.id, role: "admin" });
    expect(await state()).toEqual(["admin", "administrator"]);

    await broken();
    await admin.setMemberAccess(s.ctx, { userId: user.id, profileId: s.administratorId });
    expect(await state()).toEqual(["admin", "administrator"]);

    await broken();
    const listed = (await admin.listMemberAccess(s.ctx)).find((row) => row.userId === user.id);
    expect([listed?.role, ...(await state())]).toEqual(["admin", "admin", "administrator"]);
    const members = await listMembers(s.ctx);
    expect(members.find(({ userId }) => userId === user.id)?.role).toBe("admin");
    const [organization] = await listOrganizationsForUser(user.id);
    expect(organization?.role).toBe("admin");

    // The update of an installed database puts the copy right for those who read it.
    const file = join(defaultMigrationsDir, "0383_member_roles_follow_profiles.sql");
    await getDb().execute(sql.raw(await readFile(file, "utf8")));
    const { rows } = await getDb().execute(sql`SELECT role FROM memberships
      WHERE organization_id = ${s.ctx.orgId} AND user_id = ${user.id}`);
    expect(rows).toEqual([{ role: "admin" }]);
  });

  it("knows every column of the database that names a role", async () => {
    const { rows } = await getDb().execute(sql`
      SELECT c.conrelid::regclass::text AS "table", a.attname AS "column"
      FROM pg_constraint c
      JOIN unnest(c.conkey, c.confkey) AS k(own, other) ON true
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.own
      JOIN pg_attribute o ON o.attrelid = c.confrelid AND o.attnum = k.other
      WHERE c.contype = 'f' AND c.confrelid = 'access_roles'::regclass AND o.attname = 'id'`);
    const named = (list: readonly { table?: unknown; column?: unknown }[]) =>
      [...new Set(list.map(({ table, column }) => `${table}.${column}`))].sort();
    // The members of a role are asked for on their own.
    const members = { table: "member_access", column: "role_id" };
    expect(named(rows)).toEqual(named([...ROLE_COLUMNS, members]));
  });

  it("takes a role a document is shared with for a used one, and hands the share over", async () => {
    const s = await setup();
    const [role, other] = [
      await admin.createRole(s.ctx, { name: "Readers", parentRoleId: s.ceoId }),
      await admin.createRole(s.ctx, { name: "Unused", parentRoleId: s.ceoId }),
    ];
    const documents = new DocumentStore(s.ctx, {
      capabilities: async () => ({ view: true, createTeamFolder: true, editTeamFolder: true }),
    } as Partial<DocumentDeps> as DocumentDeps);
    const { id } = await documents.createFolder({ name: "Shared" });
    await documents.setShares(id, [{ type: "role", id: role.id, level: "view" }]);
    await admin.deleteRole(s.ctx, { roleId: other.id });
    await expect(admin.deleteRole(s.ctx, { roleId: role.id })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await admin.deleteRole(s.ctx, { roleId: role.id, transferRoleId: s.managerId });
    const { rows } = await withOrg(s.ctx, (tx) =>
      tx.execute(sql`SELECT role_id, level FROM document_shares WHERE node_id = ${id}`),
    );
    expect(rows).toEqual([{ role_id: s.managerId, level: "view" }]);
  });

  /** Something made by the owner and shared with the role, for every kind of share. */
  const shareEverything = (s: Awaited<ReturnType<typeof setup>>, roleId: string) => {
    const [org, by] = [s.ctx.orgId, s.ctx.userId];
    const made = {
      document_shares: sql`INSERT INTO document_nodes (organization_id, kind, name, created_by, modified_by)
        VALUES (${org}, 'folder', 'Shared', ${by}, ${by}) RETURNING id`,
      email_template_shares: sql`INSERT INTO email_templates (organization_id, module, name, status, visibility, created_by, modified_by)
        VALUES (${org}, 'Leads', 'Shared', 'active', 'shared', ${by}, ${by}) RETURNING id`,
      inventory_template_shares: sql`INSERT INTO inventory_templates (organization_id, module, name, definition, visibility, created_by)
        VALUES (${org}, 'Quotes', 'Shared', '{}', 'shared', ${by}) RETURNING id`,
      macro_shares: sql`INSERT INTO macros (organization_id, module, name, actions, visibility, created_by)
        VALUES (${org}, 'Leads', 'Shared', '[]', 'shared', ${by}) RETURNING id`,
    };
    return ROLE_COLUMNS.flatMap(({ table, shared }) =>
      shared
        ? [
            {
              table,
              share: () =>
                withOrg(s.ctx, async (tx) => {
                  const { rows } = await tx.execute(made[table as keyof typeof made]);
                  const what =
                    { document_shares: "node_id", macro_shares: "macro_id" }[table] ??
                    "template_id";
                  const more = table === "document_shares" ? sql`'admin', ${by}` : null;
                  await tx.execute(sql`INSERT INTO ${sql.identifier(table)}
                    (organization_id, ${sql.identifier(what)}, role_id${more ? sql`, level, created_by` : sql``})
                    VALUES (${org}, ${rows[0]?.id}, ${roleId}${more ? sql`, ${more}` : sql``})`);
                }),
              roles: async () =>
                (
                  await withOrg(s.ctx, (tx) =>
                    tx.execute(
                      sql`SELECT role_id FROM ${sql.identifier(table)} WHERE organization_id = ${org}`,
                    ),
                  )
                ).rows.map(({ role_id }) => role_id),
            },
          ]
        : [],
    );
  };

  it("leaves it to administrators to hand over what is shared with a role", async () => {
    const s = await setup();
    const profile = await admin.cloneProfile(s.ctx, {
      sourceProfileId: s.standardId,
      name: "People",
    });
    const permissions = structuredClone(profile.permissions);
    permissions.admin.userManagement = true;
    await admin.updateProfile(s.ctx, { profileId: profile.id, permissions });
    const { ctx } = await addAccessTestMember(s.ctx, { profile: profile.id, role: "Manager" });
    const below = () => admin.createRole(s.ctx, { name: "Below", parentRoleId: s.managerId });
    const unshared = await below();
    await admin.deleteRole(ctx, { roleId: unshared.id, transferRoleId: s.managerId });
    for (const index of [0, 1, 2, 3]) {
      const role = await below();
      const one = shareEverything(s, role.id)[index];
      await one?.share();
      for (const transferRoleId of [undefined, s.managerId])
        await expect(
          admin.deleteRole(ctx, { roleId: role.id, ...(transferRoleId && { transferRoleId }) }),
          one?.table,
        ).rejects.toMatchObject({ messageKey: "roleHasShares" });
      expect(await one?.roles()).toEqual([role.id]);
      await admin.deleteRole(s.ctx, { roleId: role.id, transferRoleId: s.managerId });
      expect(await one?.roles()).toEqual([s.managerId]);
    }
  });

  /** Runs a statement on another connection, and `work` until that waits; then both finish. */
  const whileHeld = async (statement: string, values: unknown[], work: () => Promise<unknown>) => {
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    const holder = await pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query(statement, values);
      const done = work().catch((error: unknown) => error);
      const { rows } = await holder.query("SELECT pg_backend_pid() AS pid");
      await expect
        .poll(async () => {
          const waiting = await pool.query(
            "SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))",
            [rows[0].pid],
          );
          return waiting.rowCount;
        })
        .toBeGreaterThan(0);
      await holder.query("COMMIT");
      return await done;
    } finally {
      holder.release();
      await pool.end();
    }
  };
  async function sharedFolder() {
    const s = await setup();
    const role = await admin.createRole(s.ctx, { name: "Readers", parentRoleId: s.ceoId });
    const documents = new DocumentStore(s.ctx, {
      capabilities: async () => ({ view: true, createTeamFolder: true, editTeamFolder: true }),
    } as Partial<DocumentDeps> as DocumentDeps);
    const { id } = await documents.createFolder({ name: "Shared" });
    return { ...s, role, documents, id };
  }

  it("hands over also what is shared with a role while it is deleted", async () => {
    const { ctx, role, documents, id, managerId } = await sharedFolder();
    const share = `INSERT INTO document_shares (organization_id, node_id, role_id, level, created_by)
      VALUES ($1, $2, $3, 'view', $4)`;
    await whileHeld(share, [ctx.orgId, id, role.id, ctx.userId], () =>
      admin.deleteRole(ctx, { roleId: role.id, transferRoleId: managerId }),
    );
    const { shares } = await documents.listShares(id);
    expect(shares.map(({ subject }) => subject.id)).toEqual([managerId]);
  });

  it("tells who shares something with a role that is just deleted that it is gone", async () => {
    const { ctx, role, documents, id } = await sharedFolder();
    const failed = await whileHeld(
      "DELETE FROM access_roles WHERE organization_id = $1 AND id = $2",
      [ctx.orgId, role.id],
      () => documents.setShares(id, [{ type: "role", id: role.id, level: "view" }]),
    );
    expect(failed).toBeInstanceOf(ValidationError);
  });

  it("requires a replacement only for invitations that can still be accepted", async () => {
    const s = await setup();
    const clone = await admin.cloneProfile(s.ctx, {
      sourceProfileId: s.standardId,
      name: "Invites",
    });
    const invite = async (status: string) =>
      (
        await createInvitation(s.ctx, {
          email: `${status}-${clone.id}@example.test`,
          role: "member",
          profileId: clone.id,
        })
      ).invitation.id;
    const update = (id: string, values: Partial<typeof schema.invitations.$inferInsert>) =>
      getDb().update(schema.invitations).set(values).where(eq(schema.invitations.id, id));
    const accepted = await invite("accepted");
    const revoked = await invite("revoked");
    const expired = await invite("expired");
    await update(accepted, { acceptedAt: new Date() });
    await update(revoked, { revokedAt: new Date() });
    await update(expired, { expiresAt: new Date(0) });
    expect(await admin.getProfile(s.ctx, clone.id)).toMatchObject({
      memberCount: 0,
      hasPendingInvitations: false,
    });
    await admin.deleteProfile(s.ctx, { profileId: clone.id });
    for (const id of [accepted, revoked, expired]) {
      expect(
        await first(getDb().select().from(schema.invitations).where(eq(schema.invitations.id, id))),
      ).toMatchObject({ profileId: null });
    }

    const another = await admin.cloneProfile(s.ctx, {
      sourceProfileId: s.standardId,
      name: "Pending",
    });
    const { invitation } = await createInvitation(s.ctx, {
      email: `pending-${another.id}@example.test`,
      role: "member",
      profileId: another.id,
    });
    expect(await admin.getProfile(s.ctx, another.id)).toMatchObject({
      memberCount: 0,
      hasPendingInvitations: true,
    });
    await expect(admin.deleteProfile(s.ctx, { profileId: another.id })).rejects.toMatchObject({
      fieldErrors: { replacementProfileId: ["Choose a replacement profile."] },
    });
    await admin.deleteProfile(s.ctx, { profileId: another.id, replacementProfileId: s.standardId });
    expect(
      await first(
        getDb().select().from(schema.invitations).where(eq(schema.invitations.id, invitation.id)),
      ),
    ).toMatchObject({ profileId: s.standardId });
  });

  it("field permissions: put, get, replace, required and system field rules, administrator fixed", async () => {
    const s = await setup();
    const clone = await admin.cloneProfile(s.ctx, { sourceProfileId: s.standardId, name: "F" });
    await admin.putFieldPermissions(s.ctx, {
      profileId: clone.id,
      module: "Leads",
      fields: [
        { field: "Phone", access: "read_only" },
        { field: "Email", access: "hidden" },
      ],
    });
    expect(
      await admin.getFieldPermissions(s.ctx, { profileId: clone.id, module: "Leads" }),
    ).toEqual([
      { field: "Email", access: "hidden" },
      { field: "Phone", access: "read_only" },
    ]);
    await expect(
      admin.putFieldPermissions(
        s.ctx,
        {
          profileId: clone.id,
          module: "Leads",
          fields: [{ field: "Last_Name", access: "hidden" }],
        },
        () => ["Last_Name"],
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      admin.putFieldPermissions(s.ctx, {
        profileId: clone.id,
        module: "Leads",
        fields: [{ field: "Created_By", access: "hidden" }],
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      admin.putFieldPermissions(s.ctx, {
        profileId: s.administratorId,
        module: "Leads",
        fields: [],
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      admin.putFieldPermissions(s.ctx, { profileId: clone.id, module: "Nope", fields: [] }),
    ).rejects.toBeInstanceOf(ValidationError);
    // The failed requests did not change anything; the clone of a profile carries its rows.
    const copy = await admin.cloneProfile(s.ctx, { sourceProfileId: clone.id, name: "F2" });
    expect(
      await admin.getFieldPermissions(s.ctx, { profileId: copy.id, module: "Leads" }),
    ).toHaveLength(2);
    await admin.putFieldPermissions(s.ctx, { profileId: clone.id, module: "Leads", fields: [] });
    expect(
      await admin.getFieldPermissions(s.ctx, { profileId: clone.id, module: "Leads" }),
    ).toEqual([]);
    // Deleting a profile removes its field rows (cascade).
    await admin.deleteProfile(s.ctx, { profileId: copy.id });
    const rows = await getDb()
      .select()
      .from(schema.accessFieldPermissions)
      .where(eq(schema.accessFieldPermissions.profileId, copy.id));
    expect(rows).toEqual([]);
  });
});

describe("roles", () => {
  it("creates under a parent, rejects cycles, protects the root, deletes with transfer", async () => {
    const s = await setup();
    const a = await admin.createRole(s.ctx, { name: "A", parentRoleId: s.managerId });
    const b = await admin.createRole(s.ctx, { name: "B", parentRoleId: a.id });
    await expect(
      admin.createRole(s.ctx, { name: "a", parentRoleId: s.ceoId }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      admin.updateRole(s.ctx, { roleId: a.id, parentRoleId: b.id }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      admin.updateRole(s.ctx, { roleId: s.ceoId, parentRoleId: a.id }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      admin.deleteRole(s.ctx, { roleId: s.ceoId, transferRoleId: s.managerId }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      admin.deleteRole(s.ctx, { roleId: a.id, transferRoleId: b.id }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      admin.deleteRole(s.ctx, { roleId: a.id, transferRoleId: a.id }),
    ).rejects.toBeInstanceOf(ValidationError);

    const member = await addAccessTestMember(s.ctx, { role: "A" });
    const group = await admin.createGroup(s.ctx, {
      name: "Ga",
      members: [{ kind: "role", id: a.id }],
    });
    const rule = await admin.createSharingRule(s.ctx, {
      module: "Leads",
      name: "r",
      sourceKind: "role",
      sourceId: a.id,
      targetKind: "role_and_subordinates",
      targetId: a.id,
      level: "read",
    });
    await admin.deleteRole(s.ctx, { roleId: a.id, transferRoleId: s.managerId });
    const roles = await admin.listRoles(s.ctx);
    expect(roles.find((r) => r.id === b.id)?.parentRoleId).toBe(s.managerId);
    expect(
      (await getAccessSnapshot(await requireOrgContext(member.headers, s.ctx.orgSlug))).roleId,
    ).toBe(s.managerId);
    expect((await admin.getGroup(s.ctx, group.id)).members).toEqual([
      { kind: "role", id: s.managerId },
    ]);
    const rules = await admin.listSharingRules(s.ctx, "Leads");
    expect(rules.find((r) => r.id === rule.id)).toMatchObject({
      sourceId: s.managerId,
      targetId: s.managerId,
    });
  });
});

describe("groups, defaults, rules, assignment", () => {
  it("groups reject cycles, self membership, depth over 5, unknown members and in-use deletion", async () => {
    const s = await setup();
    const g = async (n: string) => admin.createGroup(s.ctx, { name: n });
    const [g0, g1, g2, g3, g4, g5] = [
      await g("g0"),
      await g("g1"),
      await g("g2"),
      await g("g3"),
      await g("g4"),
      await g("g5"),
    ] as [
      Awaited<ReturnType<typeof g>>,
      Awaited<ReturnType<typeof g>>,
      Awaited<ReturnType<typeof g>>,
      Awaited<ReturnType<typeof g>>,
      Awaited<ReturnType<typeof g>>,
      Awaited<ReturnType<typeof g>>,
    ];
    const nest = (parent: { id: string }, child: { id: string }) =>
      admin.updateGroup(s.ctx, { groupId: parent.id, members: [{ kind: "group", id: child.id }] });
    await nest(g0, g1);
    await nest(g1, g2);
    await nest(g2, g3);
    await nest(g3, g4);
    await expect(nest(g4, g0)).rejects.toBeInstanceOf(ValidationError); // cycle
    await expect(nest(g0, g0)).rejects.toBeInstanceOf(ValidationError); // self
    await expect(nest(g4, g5)).rejects.toBeInstanceOf(ValidationError); // depth 6
    await expect(
      admin.updateGroup(s.ctx, {
        groupId: g5.id,
        members: [{ kind: "user", id: crypto.randomUUID() }],
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(admin.deleteGroup(s.ctx, { groupId: g1.id })).rejects.toBeInstanceOf(
      ConflictError,
    );
    await admin.deleteGroup(s.ctx, { groupId: g5.id });
  });

  it("module defaults and sharing rules (limit 50 per module)", async () => {
    const s = await setup();
    await admin.putModuleDefaults(s.ctx, {
      defaults: [{ module: "Leads", level: "public_read_write" }],
    });
    expect((await admin.getModuleDefaults(s.ctx)).find((d) => d.module === "Leads")?.level).toBe(
      "public_read_write",
    );
    await expect(
      admin.putModuleDefaults(s.ctx, { defaults: [{ module: "Nope", level: "private" }] }),
    ).rejects.toBeInstanceOf(ValidationError);
    const base = {
      module: "Deals",
      sourceKind: "role",
      sourceId: s.managerId,
      targetKind: "role",
      targetId: s.ceoId,
      level: "read",
    } as const;
    for (let i = 0; i < 50; i++) await admin.createSharingRule(s.ctx, { ...base, name: `r${i}` });
    await expect(admin.createSharingRule(s.ctx, { ...base, name: "over" })).rejects.toMatchObject({
      reason: "limit",
    });
    await expect(
      admin.createSharingRule(s.ctx, {
        ...base,
        module: "Leads",
        name: "x",
        sourceId: crypto.randomUUID(),
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    const rules = await admin.listSharingRules(s.ctx, "Deals");
    const target = rules[0];
    if (!target) throw new Error("rule");
    await expect(
      admin.updateSharingRule(s.ctx, target.id, { ...base, module: "Leads", name: "m" }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(
      (
        await admin.updateSharingRule(s.ctx, target.id, {
          ...base,
          name: "renamed",
          level: "read_write",
        })
      ).level,
    ).toBe("read_write");
    await admin.deleteSharingRule(s.ctx, target.id);
    expect(await admin.listSharingRules(s.ctx, "Deals")).toHaveLength(49);
  });

  it("owner immutability and lockout guard", async () => {
    const s = await setup();
    const second = await addAccessTestMember(s.ctx, { profile: "administrator", role: "Manager" });
    await expect(
      admin.setMemberAccess(second.ctx, { userId: s.ctx.userId, profileId: s.standardId }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      admin.setMemberAccess(s.ctx, { userId: s.ctx.userId, roleId: s.managerId }),
    ).rejects.toBeInstanceOf(ConflictError);
    const row = await admin.setMemberAccess(s.ctx, {
      userId: second.user.id,
      profileId: s.standardId,
      roleId: s.ceoId,
    });
    expect([row.profileId, row.roleId, row.isOwner]).toEqual([s.standardId, s.ceoId, false]);
    const [ms] = await getDb()
      .select({ role: schema.memberships.role })
      .from(schema.memberships)
      .where(
        and(
          eq(schema.memberships.organizationId, s.org.id),
          eq(schema.memberships.userId, second.user.id),
        ),
      );
    expect(ms?.role).toBe("member");
    // Without an owner the last Administrator cannot be demoted.
    await getDb()
      .update(schema.organizations)
      .set({ ownerUserId: null })
      .where(eq(schema.organizations.id, s.org.id));
    await expect(
      admin.setMemberAccess(s.ctx, { userId: s.ctx.userId, profileId: s.standardId }),
    ).rejects.toMatchObject({ message: "An organization must have an Administrator." });
    expect(
      (await admin.listMemberAccess(s.ctx)).find((m) => m.userId === s.ctx.userId)?.profileId,
    ).toBe(s.administratorId);
  });
});

describe("database constraints and RLS", () => {
  it("one root role, one system profile per kind, restrict on in-use rows", async () => {
    const s = await setup();
    const db = getDb();
    await expect(
      db
        .insert(schema.accessRoles)
        .values({ organizationId: s.org.id, name: "Second root", parentRoleId: null }),
    ).rejects.toThrow();
    await expect(
      db.insert(schema.accessProfiles).values({
        organizationId: s.org.id,
        name: "Another admin",
        kind: "administrator",
        permissions: {},
      }),
    ).rejects.toThrow();
    await expect(
      db.delete(schema.accessProfiles).where(eq(schema.accessProfiles.id, s.administratorId)),
    ).rejects.toThrow();
    await expect(
      db.delete(schema.accessRoles).where(eq(schema.accessRoles.id, s.ceoId)),
    ).rejects.toThrow();
    await expect(
      db
        .insert(schema.accessRoles)
        .values({ organizationId: s.org.id, name: "ceo", parentRoleId: s.ceoId }),
    ).rejects.toThrow(); // case-insensitive unique name
    // Removing a member cascades its assignment.
    const member = await addAccessTestMember(s.ctx);
    await db.delete(schema.memberships).where(eq(schema.memberships.userId, member.user.id));
    expect(
      await db
        .select()
        .from(schema.memberAccess)
        .where(eq(schema.memberAccess.userId, member.user.id)),
    ).toEqual([]);
  });

  describe("as crm_app", () => {
    let pool: pg.Pool;
    let owner: pg.Client;
    beforeAll(async () => {
      owner = new pg.Client({ connectionString: process.env.DATABASE_URL });
      await owner.connect();
      const url = new URL(process.env.DATABASE_URL ?? "");
      url.username = "crm_app";
      url.password = "test-runtime";
      pool = new pg.Pool({ connectionString: url.toString(), max: 2 });
    });
    afterAll(async () => {
      await pool?.end();
      await owner?.end();
    });
    const TABLES = [
      "access_profiles",
      "access_field_permissions",
      "access_roles",
      "access_groups",
      "access_group_members",
      "access_module_defaults",
      "access_sharing_rules",
      "member_access",
      "access_versions",
    ];
    const asOrg = async <T>(
      orgId: string | null,
      run: (c: pg.PoolClient) => Promise<T>,
    ): Promise<T> => {
      const client = await pool.connect();
      try {
        await client.query("begin");
        if (orgId) await client.query("select set_config('app.org_id', $1, true)", [orgId]);
        const out = await run(client);
        await client.query("rollback");
        return out;
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    };

    it("sees nothing without a tenant context and only its own tenant with one", async () => {
      const a = await setup();
      const b = await setup();
      for (const t of [a, b]) {
        await admin.createGroup(t.ctx, {
          name: "Group",
          members: [{ kind: "user", id: t.ctx.userId }],
        });
        await admin.putFieldPermissions(t.ctx, {
          profileId: t.standardId,
          module: "Leads",
          fields: [{ field: "Phone", access: "hidden" }],
        });
        await admin.createSharingRule(t.ctx, {
          module: "Leads",
          name: "r",
          sourceKind: "role",
          sourceId: t.managerId,
          targetKind: "role",
          targetId: t.ceoId,
          level: "read",
        });
      }
      for (const table of TABLES) {
        expect(
          await asOrg(null, async (c) => (await c.query(`select 1 from ${table}`)).rowCount),
        ).toBe(0);
        const rows = await asOrg(
          a.org.id,
          async (c) => (await c.query(`select distinct organization_id from ${table}`)).rows,
        );
        expect(rows).toEqual([{ organization_id: a.org.id }]);
        const other = await asOrg(
          b.org.id,
          async (c) => (await c.query(`select distinct organization_id from ${table}`)).rows,
        );
        expect(other).toEqual([{ organization_id: b.org.id }]);
      }
    });

    it("cannot write another tenant's rows (WITH CHECK), nor update or delete them", async () => {
      const a = await setup();
      const b = await setup();
      await expect(
        asOrg(a.org.id, (c) =>
          c.query("insert into access_groups (organization_id, name) values ($1, 'leak')", [
            b.org.id,
          ]),
        ),
      ).rejects.toThrow();
      await expect(
        asOrg(null, (c) =>
          c.query(
            "insert into access_module_defaults (organization_id, module, level) values ($1, 'X', 'private')",
            [a.org.id],
          ),
        ),
      ).rejects.toThrow();
      const updated = await asOrg(a.org.id, (c) =>
        c.query("update access_profiles set description = 'x' where organization_id = $1", [
          b.org.id,
        ]),
      );
      expect(updated.rowCount).toBe(0);
      const deleted = await asOrg(a.org.id, (c) =>
        c.query(
          "delete from access_roles where organization_id = $1 and parent_role_id is not null",
          [b.org.id],
        ),
      );
      expect(deleted.rowCount).toBe(0);
      // The runtime role has no DDL and no TRUNCATE on the access tables.
      await expect(asOrg(a.org.id, (c) => c.query("truncate access_profiles"))).rejects.toThrow();
    });
  });
});
