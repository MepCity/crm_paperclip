import { randomBytes } from "node:crypto";
import { schema } from "@crm/db";
import { and, eq, sql } from "drizzle-orm";
import { bumpAccessVersion } from "./access/seed";
import { type AppId, installApp } from "./apps";
import { getSession, handleAuthRequest, type SessionUser } from "./auth";
import { getDb } from "./database";
import {
  acceptInvitation,
  createInvitation,
  createOrganization,
  type OrgContext,
  requireOrgContext,
} from "./tenancy";

type Overrides = Partial<{ name: string; email: string; password: string }>;

export async function createTestUser(
  overrides: Overrides = {},
): Promise<{ user: SessionUser; headers: Headers }> {
  const url = process.env.APP_URL ?? "http://127.0.0.1:3000";
  const response = await handleAuthRequest(
    new Request(`${url}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: new URL(url).origin },
      body: JSON.stringify({
        name: overrides.name ?? "Test User",
        email: overrides.email ?? `test-${randomBytes(8).toString("hex")}@example.test`,
        password: overrides.password ?? randomBytes(20).toString("hex"),
      }),
    }),
  );
  if (!response.ok)
    throw new Error(`Test sign-up failed: ${response.status} ${await response.text()}`);
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("Test sign-up did not set a session cookie");
  const headers = new Headers({ cookie });
  const session = await getSession(headers);
  if (!session) throw new Error("Test sign-up did not create a session");
  return { user: session.user, headers };
}

export async function createTestOrganization(user?: { user: SessionUser; headers: Headers }) {
  const admin = user ?? (await createTestUser());
  const slug = `test-${randomBytes(8).toString("hex")}`;
  const org = await createOrganization(admin.user, { name: "Test Organization", slug });
  const ctx = await requireOrgContext(admin.headers, slug);
  return { org, ctx, admin };
}

/**
 * Lets a test organization write to people; every organization starts closed. The permission
 * counts from long ago, because the clocks of tests do.
 */
export const setTestMailSending = (
  { orgId }: Pick<OrgContext, "orgId">,
  mode: "closed" | "test" | "open" = "open",
  testAddress: string | null = null,
) =>
  getDb().execute(sql`
    INSERT INTO mail_sender_settings
      (organization_id, sending, test_address, sending_since, test_address_since)
    VALUES (${orgId}, ${mode}, ${testAddress}, to_timestamp(0), to_timestamp(0))
    ON CONFLICT (organization_id) DO UPDATE
      SET sending = excluded.sending, test_address = excluded.test_address,
        sending_since = excluded.sending_since, test_address_since = excluded.test_address_since`);

export async function addTestMember(ctx: OrgContext, role: "admin" | "member") {
  const { user, headers } = await createTestUser();
  const { token } = await createInvitation(ctx, { email: user.email, role });
  await acceptInvitation(user, { token });
  return { user, headers, ctx: await requireOrgContext(headers, ctx.orgSlug) };
}

/** Installs apps for a test; the context answers with the rights that follow from it. */
export async function installTestApps(ctx: OrgContext, ...apps: AppId[]): Promise<OrgContext> {
  for (const app of apps) await installApp(ctx, app);
  const [row] = await getDb()
    .select({ version: schema.accessVersions.version })
    .from(schema.accessVersions)
    .where(eq(schema.accessVersions.organizationId, ctx.orgId));
  return Object.assign(ctx, { accessVersion: row?.version });
}

/**
 * Adds a member with an explicit access profile and role (ADR 0017 fixtures). Both default to
 * the seeded Standard profile in the Manager role.
 */
export async function addAccessTestMember(
  ctx: OrgContext,
  options: { profile?: "administrator" | "standard" | string; role?: string } = {},
) {
  const { user, headers } = await createTestUser();
  await assignAccess(ctx.orgSlug, user.id, options);
  return { user, headers, ctx: await requireOrgContext(headers, ctx.orgSlug) };
}

async function assignAccess(
  orgSlug: string,
  userId: string,
  options: { profile?: string; role?: string },
) {
  await getDb().transaction(async (tx) => {
    const [org] = await tx
      .select({ id: schema.organizations.id })
      .from(schema.organizations)
      .where(eq(schema.organizations.slug, orgSlug));
    if (!org) throw new Error("Unknown organization");
    const profileName = options.profile ?? "standard";
    const [profile] = await tx
      .select({ id: schema.accessProfiles.id, kind: schema.accessProfiles.kind })
      .from(schema.accessProfiles)
      .where(
        and(
          eq(schema.accessProfiles.organizationId, org.id),
          profileName === "administrator" || profileName === "standard"
            ? eq(schema.accessProfiles.kind, profileName)
            : eq(schema.accessProfiles.id, profileName),
        ),
      );
    const [role] = await tx
      .select({ id: schema.accessRoles.id })
      .from(schema.accessRoles)
      .where(
        and(
          eq(schema.accessRoles.organizationId, org.id),
          eq(schema.accessRoles.name, options.role ?? "Manager"),
        ),
      );
    if (!profile || !role) throw new Error("Missing seeded profile or role");
    await tx.insert(schema.memberships).values({
      organizationId: org.id,
      userId,
      role: profile.kind === "administrator" ? "admin" : "member",
    });
    await tx
      .insert(schema.memberAccess)
      .values({ organizationId: org.id, userId, profileId: profile.id, roleId: role.id });
    await bumpAccessVersion(tx, org.id);
  });
}

/**
 * E2E fixture: a user with the Standard profile in the Manager role, joined straight to an
 * existing organisation by slug (no invitation). Sign in with the returned email and password.
 */
export async function createStandardManagerUser(orgSlug: string, role = "Manager") {
  const password = randomBytes(12).toString("hex");
  const { user } = await createTestUser({ name: "Standard Manager", password });
  await assignAccess(orgSlug, user.id, { profile: "standard", role });
  return { email: user.email, password, userId: user.id };
}

/** Supplies a synthetic verification and mailbox for tests that never contact a provider. */
export async function markOrganizationAddressVerified(orgSlug: string, address: string) {
  const normalized = address.trim().toLowerCase();
  await getDb().transaction(async (tx) => {
    await tx.execute(sql`
      INSERT INTO mail_mailboxes (organization_id, id, owner_user_id, provider, status, address,
        credential_ref, sync_window_days, folders)
      SELECT id, 'fixture-organization-mailbox', owner_user_id, 'google', 'connected',
        ${normalized}, 'fixture-organization-grant', 30, ARRAY['sent']
      FROM organizations WHERE slug = ${orgSlug}
      ON CONFLICT (organization_id, owner_user_id) DO NOTHING`);
    await tx.execute(sql`
      UPDATE organization_email_addresses a SET status = 'verified',
        delivery_mailbox_id = b.id, verified_mailbox_address = lower(btrim(b.address))
      FROM organizations o JOIN mail_mailboxes b ON b.organization_id = o.id
        AND b.owner_user_id = o.owner_user_id
      WHERE o.slug = ${orgSlug} AND a.organization_id = o.id AND a.address_normalized = ${normalized}
        AND b.status = 'connected' AND b.address IS NOT NULL`);
  });
}

export { resetAuthThrottleForTests } from "./auth/throttle";
export { runDueJobs } from "./jobs/testing";
