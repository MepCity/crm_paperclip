import { createHash } from "node:crypto";
import { and, eq, schema, sql } from "@crm/db";
import { hashPassword } from "better-auth/crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cloneProfile,
  createGroup,
  createRole,
  deleteGroup,
  deleteRole,
  listProfiles,
  listRoles,
  updateGroup,
  updateProfile,
} from "../access";
import { listLogins } from "../audit-log";
import {
  beginSecondFactor,
  finishSecondFactor,
  getAccountSecurity,
  newRecoveryCodes,
  removeSecondFactor,
  turnOffSecondFactor,
} from "../auth/account-security";
import { createAdminResetToken } from "../auth/admin-reset";
import { DEV_ADMIN_EMAIL } from "../auth/dev-login";
import { getSession, handleAuthRequest } from "../auth/index";
import { seedDevAdmin } from "../auth/seed-dev-admin";
import { resetAuthThrottleForTests } from "../auth/throttle";
import { getDb } from "../database";
import {
  createInvitation,
  listOrganizationsForUser,
  type OrgContext,
  requireOrgContext,
  sessionContext,
  withOrg,
} from "../tenancy";
import { addAccessTestMember, createTestOrganization, createTestUser } from "../testing";
import { noteActivity } from "./entry";
import type { Assignee, PasswordRules, PolicyRules } from "./model";
import {
  deleteSecurityPolicy,
  listSecurityPolicies,
  orderSecurityPolicies,
  saveDefaultPolicy,
  saveSecurityPolicy,
} from "./policies";
import { totpAt, totpStep } from "./totp";

const HERE = "192.0.2.10";
const PASSWORD: PasswordRules = {
  minLength: 12,
  mixedCase: true,
  digits: 1,
  specials: 1,
  maxAgeDays: 0,
  history: 0,
};
const GOOD = "Deneme-Parola-1";

// The library's own limits per address start with it; they are not what is tested here.
beforeAll(() => getSession(new Headers()));
beforeEach(() => {
  resetAuthThrottleForTests();
  vi.stubEnv("TRUST_PROXY", "1");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** The cookies of a browser, kept from answer to answer. */
class Browser {
  private readonly jar = new Map<string, string>();
  constructor(readonly address = HERE) {}
  get headers() {
    return new Headers({
      cookie: [...this.jar].map(([name, value]) => `${name}=${value}`).join("; "),
      "x-forwarded-for": `198.51.100.99, ${this.address}`,
    });
  }
  async post(path: string, body: object) {
    const headers = this.headers;
    headers.set("content-type", "application/json");
    headers.set("origin", new URL(process.env.APP_URL ?? "").origin);
    const response = await handleAuthRequest(
      new Request(`${process.env.APP_URL}/api/auth/${path}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      }),
    );
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = "", ...attributes] = cookie.split("; ");
      const name = pair.slice(0, pair.indexOf("="));
      if (attributes.some((text) => /^max-age=0$/i.test(text))) this.jar.delete(name);
      else this.jar.set(name, pair.slice(name.length + 1));
    }
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }
  signIn = (email: string, password: string) => this.post("sign-in/email", { email, password });
  session = () => getSession(this.headers);
  enter = (ctx: OrgContext) => requireOrgContext(this.headers, ctx.orgSlug);
}

const setRules = (ctx: OrgContext, rules: PolicyRules, address: string | null = HERE) =>
  saveDefaultPolicy(ctx, rules, address);

async function member(ctx: OrgContext, options?: Parameters<typeof addAccessTestMember>[1]) {
  const added = await addAccessTestMember(ctx, options);
  const password = "old-password-1";
  const { user } = added;
  await getDb()
    .update(schema.accounts)
    .set({ password: await hashPassword(password) })
    .where(eq(schema.accounts.userId, user.id));
  return { ...added, password };
}

/** Turns two-step sign-in on and returns what the person now has. */
async function enrol(browser: Browser, password: string) {
  const session = await browser.session();
  if (!session) throw new Error("not signed in");
  const { secret } = await beginSecondFactor(session.user, password);
  const step = totpStep(new Date());
  const recovery = await finishSecondFactor(session, totpAt(secret, step - 1));
  return { secret, recovery, step, session };
}

describe("who may set policies", () => {
  it("is for administrators, not for people who manage users", async () => {
    const { ctx } = await createTestOrganization();
    const { ctx: standard } = await member(ctx);
    for (const work of [
      () => listSecurityPolicies(standard),
      () => setRules(standard, {}),
      () => saveSecurityPolicy(standard, null, { name: "A", rules: {} }, HERE),
    ])
      await expect(work()).rejects.toMatchObject({ messageKey: "policyAdministratorsOnly" });
  });

  it("keeps policies apart between organizations", async () => {
    const one = await createTestOrganization();
    const two = await createTestOrganization();
    const id = await saveSecurityPolicy(one.ctx, null, { name: "Ofis", rules: {} }, HERE);
    expect(await listSecurityPolicies(two.ctx)).toEqual([]);
    await expect(deleteSecurityPolicy(two.ctx, id, HERE)).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(
      saveSecurityPolicy(
        two.ctx,
        null,
        { name: "X", assignees: [{ kind: "user", id: one.admin.user.id }], rules: {} },
        HERE,
      ),
    ).rejects.toMatchObject({ messageKey: "policyAssigneeGone" });
  });

  it("knows people by role, by the roles above and by group", async () => {
    const { ctx } = await createTestOrganization();
    const { user, headers } = await member(ctx);
    headers.set("x-forwarded-for", "203.0.113.5");
    const [root, manager] = (await listRoles(ctx)).map(({ id }) => id);
    const group = await createGroup(ctx, {
      name: "Saha",
      members: [{ kind: "role", id: manager ?? "" }],
    });
    let id: string | null = null;
    for (const [assignee, applies] of [
      [{ kind: "role", id: manager }, true],
      [{ kind: "role", id: root }, false],
      [{ kind: "role_and_subordinates", id: root }, true],
      [{ kind: "group", id: group.id }, true],
      [{ kind: "user", id: ctx.userId }, false],
    ] as [Assignee, boolean][]) {
      id = await saveSecurityPolicy(
        ctx,
        id,
        { name: "Ofis", assignees: [assignee], rules: { addresses: [HERE] } },
        HERE,
      );
      const entered = await requireOrgContext(headers, ctx.orgSlug).then(
        () => true,
        () => false,
      );
      expect([assignee.kind, entered]).toEqual([assignee.kind, !applies]);
    }
    expect(user.id).not.toBe(ctx.userId);
  });

  it("does not let a user manager slip out of a policy, or push an administrator out", async () => {
    const { ctx } = await createTestOrganization();
    const standard = (await listProfiles(ctx)).find(({ kind }) => kind === "standard");
    const clone = await cloneProfile(ctx, {
      sourceProfileId: standard?.id ?? "",
      name: "User manager",
    });
    const permissions = structuredClone(clone.permissions);
    permissions.admin.userManagement = true;
    await updateProfile(ctx, { profileId: clone.id, permissions });
    const { ctx: mine, user } = await member(ctx, { profile: clone.id });
    const { user: colleague } = await member(ctx);
    const people = (...ids: string[]) => ids.map((id) => ({ kind: "user" as const, id }));
    const strict = await createGroup(ctx, { name: "Strict", members: people(user.id) });
    const free = await createGroup(ctx, { name: "Free", members: [] });
    const policy = (name: string, group: string, rules: PolicyRules) =>
      saveSecurityPolicy(
        ctx,
        null,
        { name, assignees: [{ kind: "group", id: group }], rules },
        HERE,
      );
    await policy("Free", free.id, { secondFactor: { required: false } });
    await policy("Strict", strict.id, { secondFactor: { required: true }, addresses: [HERE] });
    for (const change of [
      () => updateGroup(mine, { groupId: strict.id, members: [] }),
      () => updateGroup(mine, { groupId: free.id, members: people(user.id) }),
      () => updateGroup(mine, { groupId: strict.id, members: people(user.id, ctx.userId) }),
    ])
      await expect(change()).rejects.toMatchObject({ messageKey: "policyPeopleHigher" });
    // The people a user manager is there for come and go as before.
    await updateGroup(mine, { groupId: strict.id, members: people(user.id, colleague.id) });
    await updateGroup(mine, { groupId: strict.id, name: "Office", members: people(user.id) });
    await updateGroup(ctx, { groupId: strict.id, members: [] });
  });

  it("keeps the roles and groups a policy is for", async () => {
    const { ctx } = await createTestOrganization();
    const root = (await listRoles(ctx)).find(({ parentRoleId }) => parentRoleId === null);
    const above = root?.id ?? "";
    const role = await createRole(ctx, { name: "Field", parentRoleId: above });
    const group = await createGroup(ctx, { name: "Field", members: [] });
    const id = await saveSecurityPolicy(
      ctx,
      null,
      {
        name: "Field",
        assignees: [
          { kind: "role_and_subordinates", id: role.id },
          { kind: "group", id: group.id },
        ],
        rules: { secondFactor: { required: true } },
      },
      HERE,
    );
    const removeRole = () => deleteRole(ctx, { roleId: role.id, transferRoleId: above });
    const removeGroup = () => deleteGroup(ctx, { groupId: group.id });
    await expect(removeRole()).rejects.toMatchObject({ messageKey: "roleInSecurityPolicy" });
    await expect(removeGroup()).rejects.toMatchObject({ messageKey: "groupInSecurityPolicy" });
    await deleteSecurityPolicy(ctx, id, HERE);
    await removeRole();
    await removeGroup();
  });

  it("takes each part from the first policy that has it, the default one last", async () => {
    const { ctx } = await createTestOrganization();
    const { user, headers } = await member(ctx);
    headers.set("x-forwarded-for", "203.0.113.5");
    await setRules(ctx, { addresses: [HERE] });
    await expect(requireOrgContext(headers, ctx.orgSlug)).rejects.toMatchObject({
      code: "address_not_allowed",
    });
    const mine = { assignees: [{ kind: "user" as const, id: user.id }] };
    const first = await saveSecurityPolicy(
      ctx,
      null,
      { name: "Birinci", ...mine, rules: { session: { maxDays: 5 } } },
      HERE,
    );
    await expect(requireOrgContext(headers, ctx.orgSlug)).rejects.toMatchObject({
      code: "address_not_allowed",
    });
    // An empty list lets this person in from everywhere.
    const second = await saveSecurityPolicy(
      ctx,
      null,
      { name: "İkinci", ...mine, rules: { addresses: [] } },
      HERE,
    );
    expect((await requireOrgContext(headers, ctx.orgSlug)).userId).toBe(user.id);
    const third = await saveSecurityPolicy(
      ctx,
      null,
      { name: "Üçüncü", ...mine, rules: { addresses: [HERE] } },
      HERE,
    );
    expect((await requireOrgContext(headers, ctx.orgSlug)).userId).toBe(user.id);
    await orderSecurityPolicies(ctx, [third, second, first], HERE);
    await expect(requireOrgContext(headers, ctx.orgSlug)).rejects.toMatchObject({
      code: "address_not_allowed",
    });
    expect((await listSecurityPolicies(ctx)).map(({ name }) => name)).toEqual([
      "Üçüncü",
      "İkinci",
      "Birinci",
      "default",
    ]);
    await expect(orderSecurityPolicies(ctx, [first], HERE)).rejects.toMatchObject({
      messageKey: "policiesChanged",
    });
    await expect(
      saveSecurityPolicy(ctx, null, { name: "birinci", rules: {} }, HERE),
    ).rejects.toMatchObject({ messageKey: "policyNameTaken" });
  });
});

describe("allowed addresses", () => {
  it("refuses a change that would lock out the person making it", async () => {
    const { ctx, admin } = await createTestOrganization();
    await expect(setRules(ctx, { addresses: ["203.0.113.0/24"] })).rejects.toMatchObject({
      messageKey: "policyLocksYouOut",
    });
    expect(await listSecurityPolicies(ctx)).toEqual([]);
    const exempt = await saveSecurityPolicy(
      ctx,
      null,
      {
        name: "Yönetici",
        assignees: [{ kind: "user", id: admin.user.id }],
        rules: { addresses: [HERE] },
      },
      HERE,
    );
    await setRules(ctx, { addresses: ["203.0.113.0/24"] });
    // Without the first policy the default one would be theirs.
    await expect(deleteSecurityPolicy(ctx, exempt, HERE)).rejects.toMatchObject({
      messageKey: "policyLocksYouOut",
    });
    expect(await listSecurityPolicies(ctx)).toHaveLength(2);
  });

  it("holds for a session that is named without its cookie, as every other rule", async () => {
    const { ctx } = await createTestOrganization();
    const { user, password } = await member(ctx);
    const browser = new Browser();
    await browser.signIn(user.email, password);
    const id = (await browser.session())?.sessionId ?? "";
    const from = (address: string) =>
      sessionContext(new Headers({ "x-forwarded-for": address }), id, ctx.orgId);
    await setRules(ctx, { addresses: [HERE] });
    expect(await from(HERE)).toMatchObject({ orgId: ctx.orgId, userId: user.id });
    await expect(from("203.0.113.5")).rejects.toMatchObject({ code: "address_not_allowed" });
    await setRules(ctx, { session: { maxDays: 1 } });
    await getDb()
      .update(schema.sessions)
      .set({ createdAt: new Date(Date.now() - 2 * 24 * 60 * 60_000) })
      .where(eq(schema.sessions.id, id));
    expect(await from(HERE)).toBeNull();
  });

  it("believes only the proxy, and nothing without one", async () => {
    const { ctx, admin } = await createTestOrganization();
    await setRules(ctx, { addresses: [HERE] });
    const from = (value: string | null) => {
      const headers = new Headers(admin.headers);
      if (value) headers.set("x-forwarded-for", value);
      return requireOrgContext(headers, ctx.orgSlug);
    };
    await from(`203.0.113.5, ${HERE}`);
    // The caller wrote the allowed address, the proxy added the real one.
    for (const forged of [`${HERE}, 203.0.113.5`, null])
      await expect(from(forged)).rejects.toMatchObject({ code: "address_not_allowed" });
    vi.stubEnv("TRUST_PROXY", "");
    await expect(from(HERE)).rejects.toMatchObject({ code: "address_not_allowed" });
    await expect(setRules(ctx, { addresses: [HERE] }, null)).rejects.toMatchObject({
      messageKey: "policyAddressUnknown",
    });
  });

  it("closes one organization and leaves the person's other one open", async () => {
    const closed = await createTestOrganization();
    const open = await createTestOrganization(closed.admin);
    await setRules(closed.ctx, { addresses: [HERE] });
    const headers = new Headers(closed.admin.headers);
    headers.set("x-forwarded-for", "203.0.113.5");
    await expect(requireOrgContext(headers, closed.ctx.orgSlug)).rejects.toMatchObject({
      code: "address_not_allowed",
    });
    expect((await requireOrgContext(headers, open.ctx.orgSlug)).orgId).toBe(open.ctx.orgId);
  });

  it("shows a stopped sign-in in the login history of that organization only", async () => {
    const { ctx } = await createTestOrganization();
    const { user, password } = await member(ctx);
    await setRules(ctx, { addresses: [HERE] });
    const abroad = new Browser("203.0.113.5");
    expect((await abroad.signIn(user.email, password)).status).toBe(200);
    await vi.waitFor(async () =>
      expect(
        (await listLogins(ctx, { userId: user.id })).entries.map((row) => row.outcome),
      ).toEqual(["blocked"]),
    );
  });
});

describe("password rules", () => {
  it("changes nothing for organizations without rules", async () => {
    const { ctx } = await createTestOrganization();
    const { user, password } = await member(ctx);
    const browser = new Browser();
    await browser.signIn(user.email, password);
    await browser.enter(ctx);
    expect(
      (
        await browser.post("change-password", {
          currentPassword: password,
          newPassword: "short-but-10",
        })
      ).status,
    ).toBe(200);
  });

  it("asks for a new password once a weak one was typed, and names the broken rules", async () => {
    const { ctx } = await createTestOrganization();
    const { user, password } = await member(ctx);
    const browser = new Browser();
    await browser.signIn(user.email, password);
    await setRules(ctx, { password: PASSWORD });
    // Nobody can tell from a hash whether a password is weak.
    await browser.enter(ctx);
    await browser.signIn(user.email, password);
    await expect(browser.enter(ctx)).rejects.toMatchObject({ code: "password_change_required" });
    const session = await browser.session();
    expect(session && (await getAccountSecurity(session.user))).toMatchObject({
      mustChangePassword: true,
      passwordDemands: [
        { rule: "length" },
        { rule: "mixedCase" },
        { rule: "digits" },
        { rule: "specials" },
      ],
    });
    const change = (newPassword: string, currentPassword = password) =>
      browser.post("change-password", { currentPassword, newPassword });
    expect(await change("yeni parolam")).toMatchObject({
      status: 400,
      body: {
        code: "PASSWORD_RULES",
        faults: [{ rule: "mixedCase" }, { rule: "digits" }, { rule: "specials" }],
      },
    });
    expect((await change(GOOD, "not-my-password")).status).toBe(400);
    expect((await change(GOOD)).status).toBe(200);
    await browser.enter(ctx);
  });

  it("lets a password expire, and does not take the same one again", async () => {
    const { ctx } = await createTestOrganization();
    const { user, password } = await member(ctx);
    const browser = new Browser();
    await browser.signIn(user.email, password);
    await setRules(ctx, {
      password: {
        ...PASSWORD,
        minLength: 10,
        mixedCase: false,
        specials: 0,
        maxAgeDays: 30,
        history: 2,
      },
    });
    await browser.enter(ctx);
    const age = (days: number) =>
      getDb()
        .update(schema.accounts)
        .set({ passwordChangedAt: new Date(Date.now() - days * 86_400_000) })
        .where(eq(schema.accounts.userId, user.id));
    await age(29);
    await browser.enter(ctx);
    await age(31);
    await expect(browser.enter(ctx)).rejects.toMatchObject({ code: "password_change_required" });
    const change = async (currentPassword: string, newPassword: string) =>
      (await browser.post("change-password", { currentPassword, newPassword })).status;
    expect(await change(password, password)).toBe(400);
    expect(await change(password, "second-password-2")).toBe(200);
    await browser.enter(ctx);
    expect(await change("second-password-2", password)).toBe(400);
    expect(await change("second-password-2", "third-password-3")).toBe(200);
    // Two are remembered: the present one and the one before.
    expect(await change("third-password-3", password)).toBe(200);
  });

  it("asks a reset link for the same and does not use it up on a refusal", async () => {
    const { ctx } = await createTestOrganization();
    const { user } = await member(ctx);
    await setRules(ctx, { password: PASSWORD });
    const { token } = await createAdminResetToken(ctx, { userId: user.id });
    const browser = new Browser();
    const refused = await browser.post("reset-password", { token, newPassword: "yeni-parolam-1" });
    expect(refused).toMatchObject({ status: 400, body: { code: "PASSWORD_RULES" } });
    expect((await browser.post("reset-password", { token, newPassword: GOOD })).status).toBe(200);
  });

  it("reads the token of a reset link only where the rules are checked", async () => {
    const { ctx } = await createTestOrganization();
    const { user } = await member(ctx);
    await setRules(ctx, { password: PASSWORD });
    const token = "a-token-from-a-mail";
    await getDb()
      .insert(schema.verifications)
      .values({
        identifier: createHash("sha256").update(`reset-password:${token}`).digest("base64url"),
        value: user.id,
        expiresAt: new Date(Date.now() + 60_000),
      });
    const send = (path: string, body: object) => new Browser().post(path, body);
    const weak = { newPassword: "yeni-parolam-1" };
    expect((await send("reset-password", { ...weak, token })).body).toMatchObject({
      code: "PASSWORD_RULES",
    });
    expect((await send(`reset-password?token=${token}`, weak)).status).toBe(400);
    expect((await send("reset-password", { newPassword: GOOD, token })).status).toBe(200);
  });

  it("asks people who sign up with an invitation for them as well", async () => {
    const { ctx } = await createTestOrganization();
    await setRules(ctx, { password: PASSWORD });
    const email = `invited-${crypto.randomUUID()}@example.test`;
    await createInvitation(ctx, { email, role: "member" });
    const signUp = (password: string) =>
      new Browser().post("sign-up/email", { name: "Davetli", email, password });
    expect((await signUp("yalın bir parola")).body).toMatchObject({ code: "PASSWORD_RULES" });
    expect((await signUp(GOOD)).status).toBe(200);
  });

  it("leaves the local development account its password", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("TRUST_PROXY", "1");
    await seedDevAdmin(getDb(), process.env);
    const browser = new Browser();
    expect((await browser.signIn("admin", "admin")).status).toBe(200);
    const [org] = await listOrganizationsForUser((await browser.session())?.user.id ?? "");
    const ctx = await requireOrgContext(browser.headers, org?.slug ?? "");
    try {
      await setRules(ctx, { password: { ...PASSWORD, maxAgeDays: 1 } });
      await getDb()
        .update(schema.accounts)
        .set({ passwordChangedAt: new Date(0) })
        .from(schema.users)
        .where(
          and(eq(schema.accounts.userId, schema.users.id), eq(schema.users.email, DEV_ADMIN_EMAIL)),
        );
      const again = new Browser();
      expect((await again.signIn("admin", "admin")).status).toBe(200);
      await again.enter(ctx);
    } finally {
      await setRules(ctx, {});
    }
  });
});

describe("sessions", () => {
  const ago = (sessionId: string, days: number) =>
    getDb()
      .update(schema.sessions)
      .set({ createdAt: new Date(Date.now() - days * 86_400_000) })
      .where(eq(schema.sessions.id, sessionId));

  it("ends sessions that are too old, those from before the rule included", async () => {
    const { ctx } = await createTestOrganization();
    const { user, password } = await member(ctx);
    const browser = new Browser();
    await browser.signIn(user.email, password);
    const session = await browser.session();
    await ago(session?.sessionId ?? "", 3);
    expect(await browser.session()).not.toBeNull();
    await setRules(ctx, { session: { maxDays: 2 } });
    expect(await browser.session()).toBeNull();
    // It is gone, not merely hidden: a looser rule does not bring it back.
    await setRules(ctx, {});
    expect(await browser.session()).toBeNull();
  });

  it("keeps the newest sessions when there are too many", async () => {
    const { ctx } = await createTestOrganization();
    const { user, password } = await member(ctx);
    const browsers = [new Browser(), new Browser(), new Browser()];
    for (const browser of browsers) await browser.signIn(user.email, password);
    // The session of the fixture is the oldest one.
    await setRules(ctx, { session: { maxSessions: 2 } });
    const open = await Promise.all(browsers.map((browser) => browser.session()));
    expect(open.map(Boolean)).toEqual([false, true, true]);
    await browsers[0]?.signIn(user.email, password);
    expect(await browsers[1]?.session()).toBeNull();
    expect(await browsers[2]?.session()).not.toBeNull();
  });

  it("ends an unused session, counting from the rule at the earliest", async () => {
    const { ctx } = await createTestOrganization();
    const { user, password } = await member(ctx);
    const browser = new Browser();
    await browser.signIn(user.email, password);
    const id = (await browser.session())?.sessionId ?? "";
    await ago(id, 1);
    await setRules(ctx, { session: { idleMinutes: 10 } });
    // Signed in since yesterday, but nobody could know about the rule.
    expect(await browser.session()).not.toBeNull();
    const old = (minutes: number) =>
      withOrg(ctx, (tx) =>
        tx.execute(
          `UPDATE security_policies SET updated_at = now() - interval '${minutes} minutes'
           WHERE organization_id = '${ctx.orgId}'`,
        ),
      );
    await old(20);
    // The cache knows the policy by the access version.
    await saveSecurityPolicy(ctx, null, { name: "Boş", rules: {} }, HERE);
    await noteActivity(id, new Date(Date.now() - 9 * 60_000));
    expect(await browser.session()).not.toBeNull();
    await noteActivity(id, new Date(Date.now() - 11 * 60_000));
    expect(await browser.session()).toBeNull();
  });
});

describe("two-step sign-in", () => {
  it("is asked for at once where a policy says so, and only there", async () => {
    const { ctx } = await createTestOrganization();
    const other = await createTestOrganization();
    const { user, password } = await member(ctx);
    await getDb()
      .insert(schema.memberships)
      .values({ organizationId: other.ctx.orgId, userId: user.id, role: "member" });
    const browser = new Browser();
    await browser.signIn(user.email, password);
    await setRules(ctx, { secondFactor: { required: true } });
    await expect(browser.enter(ctx)).rejects.toMatchObject({ code: "second_factor_required" });
    await browser.enter(other.ctx);
    const { session, secret, step } = await enrol(browser, password);
    await browser.enter(ctx);
    await expect(
      turnOffSecondFactor(session.user, password, totpAt(secret, step)),
    ).rejects.toMatchObject({ messageKey: "secondFactorKept" });
  });

  it("gives no session for the password alone, and none for a used or wrong code", async () => {
    const { ctx } = await createTestOrganization();
    const { user, password } = await member(ctx);
    const elsewhere = new Browser();
    await elsewhere.signIn(user.email, password);
    const browser = new Browser();
    await browser.signIn(user.email, password);
    const { secret, step } = await enrol(browser, password);
    // Whoever knew only the password is out.
    expect(await elsewhere.session()).toBeNull();
    expect(await browser.session()).not.toBeNull();

    const second = new Browser();
    const answer = await second.signIn(user.email, password);
    expect(answer).toEqual({ status: 200, body: { secondFactor: true } });
    expect(await second.session()).toBeNull();
    const code = (value: string) => second.post("sign-in/second-factor", { code: value });
    // Used for turning it on.
    expect(await code(totpAt(secret, step - 1))).toMatchObject({
      status: 401,
      body: { code: "SECOND_FACTOR_WRONG" },
    });
    const present = totpAt(secret, step);
    const twin = new Browser();
    await twin.signIn(user.email, password);
    const [one, two] = await Promise.all([
      code(present),
      twin.post("sign-in/second-factor", { code: present }),
    ]);
    // The same code in two browsers at the same moment: one of them gets in.
    expect([one.status, two.status].sort()).toEqual([200, 401]);
    expect([await second.session(), await twin.session()].filter(Boolean)).toHaveLength(1);
    // Neither does the answered challenge work once more.
    const winner = one.status === 200 ? second : twin;
    expect(
      (await winner.post("sign-in/second-factor", { code: totpAt(secret, step + 1) })).body,
    ).toMatchObject({ code: "SECOND_FACTOR_EXPIRED" });
    await vi.waitFor(async () => {
      const { entries } = await listLogins(ctx, { userId: user.id });
      expect(entries.filter(({ outcome }) => outcome === "success")).toHaveLength(3);
      expect(entries.filter(({ outcome }) => outcome === "failed")).toHaveLength(2);
    });
  });

  it("closes after five wrong codes, whatever browser they come from", async () => {
    const { ctx } = await createTestOrganization();
    const { user, password } = await member(ctx);
    const browser = new Browser();
    await browser.signIn(user.email, password);
    const { secret, step, recovery } = await enrol(browser, password);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const guess = new Browser(`203.0.113.${i + 1}`);
      await guess.signIn(user.email, password);
      statuses.push((await guess.post("sign-in/second-factor", { code: "000000" })).status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 429, 429]);
    const right = new Browser();
    await right.signIn(user.email, password);
    for (const code of [totpAt(secret, step), recovery[0] ?? ""])
      expect((await right.post("sign-in/second-factor", { code })).status).toBe(429);
    await getDb()
      .update(schema.userSecondFactors)
      .set({ lockedUntil: new Date(Date.now() - 1) })
      .where(eq(schema.userSecondFactors.userId, user.id));
    expect((await right.post("sign-in/second-factor", { code: totpAt(secret, step) })).status).toBe(
      200,
    );
  });

  it("takes each recovery code once, and new ones replace the old", async () => {
    const { ctx } = await createTestOrganization();
    const { user, password } = await member(ctx);
    const browser = new Browser();
    await browser.signIn(user.email, password);
    const { secret, step, recovery } = await enrol(browser, password);
    expect(new Set(recovery).size).toBe(10);
    const signIn = async (code: string) => {
      const next = new Browser();
      await next.signIn(user.email, password);
      return (await next.post("sign-in/second-factor", { code })).status;
    };
    expect(await signIn((recovery[0] ?? "").toLowerCase().replaceAll("-", " "))).toBe(200);
    expect(await signIn(recovery[0] ?? "")).toBe(401);
    expect((await getAccountSecurity(user)).secondFactor).toMatchObject({ recoveryCodesLeft: 9 });
    await expect(newRecoveryCodes(user, "wrong", totpAt(secret, step))).rejects.toMatchObject({
      code: "validation",
    });
    const renewed = await newRecoveryCodes(user, password, totpAt(secret, step));
    expect(await signIn(recovery[1] ?? "")).toBe(401);
    expect(await signIn(renewed[0] ?? "")).toBe(200);
  });

  it("stores nothing readable, and not for another account either", async () => {
    const { user, headers } = await createTestUser({ password: "old-password-1" });
    const { secret } = await beginSecondFactor(user, "old-password-1");
    const session = await getSession(headers);
    if (!session) throw new Error("no session");
    const recovery = await finishSecondFactor(session, totpAt(secret, totpStep(new Date())));
    const db = getDb();
    const factor = await db
      .select()
      .from(schema.userSecondFactors)
      .where(eq(schema.userSecondFactors.userId, user.id));
    const codes = await db
      .select()
      .from(schema.userRecoveryCodes)
      .where(eq(schema.userRecoveryCodes.userId, user.id));
    const stored = JSON.stringify([factor, codes]);
    for (const text of [secret, ...recovery, ...recovery.map((code) => code.replaceAll("-", ""))])
      expect(stored).not.toContain(text);
    const { secondFactorBox } = await import("./second-factor");
    expect(() =>
      secondFactorBox().open(factor[0]?.secret ?? "", {
        organizationId: `user:${crypto.randomUUID()}`,
        purpose: "second-factor",
      }),
    ).toThrow();
    await expect(beginSecondFactor(user, "old-password-1")).rejects.toMatchObject({
      messageKey: "secondFactorExists",
    });
  });

  it("can be removed by an administrator for a member, not for oneself or the owner", async () => {
    const { ctx, admin } = await createTestOrganization();
    const { user, password } = await member(ctx);
    const helper = await member(ctx, { profile: "administrator" });
    const browser = new Browser();
    await browser.signIn(user.email, password);
    await enrol(browser, password);
    await expect(
      removeSecondFactor(browserContext(ctx, user.id), { userId: helper.user.id }),
    ).rejects.toMatchObject({ code: "permission_denied" });
    for (const [who, target, key] of [
      [helper.user.id, helper.user.id, "secondFactorOwn"],
      [helper.user.id, admin.user.id, "secondFactorOwner"],
    ] as const)
      await expect(
        removeSecondFactor({ ...ctx, userId: who }, { userId: target }),
      ).rejects.toMatchObject({ messageKey: key });
    await removeSecondFactor(ctx, { userId: user.id });
    expect(await browser.session()).toBeNull();
    const next = new Browser();
    expect((await next.signIn(user.email, password)).body).not.toHaveProperty("secondFactor");
    expect(await next.session()).not.toBeNull();
    await expect(removeSecondFactor(ctx, { userId: user.id })).rejects.toMatchObject({
      messageKey: "secondFactorNone",
    });
    const actions = await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT action FROM audit_log
        WHERE organization_id = ${ctx.orgId} AND area = 'users' ORDER BY occurred_at`),
    );
    expect(actions.rows.map(({ action }) => action)).toEqual([
      "second_factor_enabled",
      "second_factor_removed",
    ]);
  });
});

describe("the way back in at the server (docs/security/security-policies.md)", () => {
  it("switches the rules of one organization off until a policy is saved again", async () => {
    const { ctx } = await createTestOrganization();
    const { user, password } = await member(ctx);
    await setRules(ctx, { addresses: ["192.0.2.0/28"] });
    const outside = new Browser("198.51.100.1");
    await outside.signIn(user.email, password);
    await expect(outside.enter(ctx)).rejects.toMatchObject({ code: "address_not_allowed" });
    await getDb().execute(
      sql`UPDATE organizations SET security_rules = false WHERE slug = ${ctx.orgSlug}`,
    );
    await expect(outside.enter(ctx)).resolves.toMatchObject({ orgId: ctx.orgId });
    await setRules(ctx, { addresses: ["192.0.2.0/24"] });
    await expect(outside.enter(ctx)).rejects.toMatchObject({ code: "address_not_allowed" });
  });
});

const browserContext = (ctx: OrgContext, userId: string): OrgContext => ({
  ...ctx,
  userId,
  role: "member",
});
