import { schema } from "@crm/db";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cloneProfile, createRole, listRoles, setMemberAccess, updateProfile } from "../access";
import { listAudit } from "../audit-log";
import { getDb } from "../database";
import {
  acceptInvitation,
  createInvitation,
  createOrganization,
  type OrgContext,
  removeMember,
} from "../tenancy";
import { addAccessTestMember, addTestMember, createTestOrganization } from "../testing";
import { ADMIN_RESET_LIMITS, createAdminResetToken } from "./admin-reset";
import { getSession, handleAuthRequest } from "./index";
import { type PasswordResetMail, setPasswordResetMailer } from "./password-reset";
import { resetAuthThrottleForTests } from "./throttle";

const NEW_PASSWORD = "new-password-1";
const HOUR = 60 * 60_000;

beforeEach(resetAuthThrottleForTests);
afterEach(() => {
  setPasswordResetMailer(null);
  vi.restoreAllMocks();
});

function post(path: string, input: object) {
  return handleAuthRequest(
    new Request(`${process.env.APP_URL}/api/auth/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
}
const redeem = (token: string, newPassword = NEW_PASSWORD) =>
  post("reset-password", { token, newPassword });
const signInStatus = async (email: string, password: string) =>
  (await post("sign-in/email", { email, password })).status;
async function expectVoid(token: string) {
  const response = await redeem(token);
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ code: "INVALID_TOKEN" });
}
const refusal = (ctx: OrgContext, userId: string) =>
  createAdminResetToken(ctx, { userId }).then(
    () => "allowed",
    (error) => error.messageKey as string,
  );
const passwordAudit = async (ctx: OrgContext) =>
  (await listAudit(ctx, { entity: "setting:users" })).entries.filter((entry) =>
    entry.action.startsWith("password_"),
  );

async function organization() {
  const { ctx } = await createTestOrganization();
  return { ctx, member: await addTestMember(ctx, "member") };
}

/** A member whose own profile holds the given rights of an administrator, in the given role. */
async function addDelegate(ctx: OrgContext, rights: object, role = "Manager") {
  const delegate = await addAccessTestMember(ctx, { role });
  const { profileId } = (await getDb()
    .select({ profileId: schema.memberAccess.profileId })
    .from(schema.memberAccess)
    .where(
      and(
        eq(schema.memberAccess.organizationId, ctx.orgId),
        eq(schema.memberAccess.userId, delegate.user.id),
      ),
    )
    .then(([row]) => row)) as { profileId: string };
  const profile = await cloneProfile(ctx, {
    sourceProfileId: profileId,
    name: `Delegate ${crypto.randomUUID().slice(0, 8)}`,
  });
  await updateProfile(ctx, {
    profileId: profile.id,
    permissions: {
      ...profile.permissions,
      admin: { ...profile.permissions.admin, ...rights },
    },
  });
  await setMemberAccess(ctx, { userId: delegate.user.id, profileId: profile.id });
  return delegate;
}

describe("a reset link made by an administrator", () => {
  it("sets a new password once, signs every device out and is noted without the link", async () => {
    const { ctx, member } = await organization();
    const log = vi.spyOn(console, "info");
    const { token, expiresAt } = await createAdminResetToken(ctx, { userId: member.user.id });
    expect(expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(HOUR);
    // Until it is used, nothing changes for the person.
    expect(await getSession(member.headers)).not.toBeNull();

    // A password that is too short does not use the link up.
    const short = await redeem(token, "short");
    expect(await short.json()).toMatchObject({ code: "PASSWORD_TOO_SHORT" });

    expect((await redeem(token)).status).toBe(200);
    expect(await getSession(member.headers)).toBeNull();
    expect(await signInStatus(member.user.email, NEW_PASSWORD)).toBe(200);
    await expectVoid(token);

    const entries = await passwordAudit(ctx);
    expect(entries.map(({ action, actorId, targetId }) => ({ action, actorId, targetId }))).toEqual(
      [
        { action: "password_reset", actorId: member.user.id, targetId: member.user.id },
        { action: "password_link_created", actorId: ctx.userId, targetId: member.user.id },
      ],
    );
    const stored = await getDb().select().from(schema.passwordResetLinks);
    expect(JSON.stringify([entries, stored])).not.toContain(token);
    expect(JSON.stringify(log.mock.calls)).not.toContain(token);
  });

  it("works for only one of two requests at the same time", async () => {
    const { ctx, member } = await organization();
    const { token } = await createAdminResetToken(ctx, { userId: member.user.id });
    const answers = await Promise.all([redeem(token), redeem(token, "other-password-1")]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 400]);
  });

  it("dies after an hour, with a newer link and with any other change of the password", async () => {
    const { ctx, member } = await organization();
    const old = await createAdminResetToken(
      ctx,
      { userId: member.user.id },
      new Date(Date.now() - HOUR - 1000),
    );
    await expectVoid(old.token);
    const first = await createAdminResetToken(ctx, { userId: member.user.id });
    const second = await createAdminResetToken(ctx, { userId: member.user.id });
    await expectVoid(first.token);

    const sent: PasswordResetMail[] = [];
    setPasswordResetMailer(async (mail) => void sent.push(mail));
    await post("request-password-reset", { email: member.user.email });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    const mailed = /#t=(\S+)/.exec(sent[0]?.text ?? "")?.[1] ?? "";
    expect((await redeem(mailed)).status).toBe(200);
    await expectVoid(second.token);
  });

  it("cannot be redeemed around the checks through the address", async () => {
    const { ctx, member } = await organization();
    const { token } = await createAdminResetToken(ctx, { userId: member.user.id });
    await removeMember(ctx, { userId: member.user.id });
    const response = await post(`reset-password?token=${token}`, { newPassword: NEW_PASSWORD });
    expect(response.status).toBe(400);
    expect(await signInStatus(member.user.email, NEW_PASSWORD)).toBe(401);
  });
});

describe("who may reset whom", () => {
  it("refuses an account that another organization uses as well, at both ends", async () => {
    const { ctx, member } = await organization();
    const other = await createTestOrganization();
    const { token } = await createAdminResetToken(ctx, { userId: member.user.id });
    const invitation = await createInvitation(other.ctx, {
      email: member.user.email,
      role: "member",
    });
    await acceptInvitation(member.user, { token: invitation.token });

    // The link was made while the account belonged to one organization only.
    await expectVoid(token);
    expect(await getSession(member.headers)).not.toBeNull();
    expect(await refusal(ctx, member.user.id)).toBe("passwordResetElsewhere");
    expect(await refusal(other.ctx, member.user.id)).toBe("passwordResetElsewhere");
    // Neither organization reads in its log that a password was changed.
    expect((await passwordAudit(ctx)).map(({ action }) => action)).toEqual([
      "password_link_created",
    ]);

    await removeMember(other.ctx, { userId: member.user.id });
    expect(await refusal(ctx, member.user.id)).toBe("allowed");
  });

  it("counts an organization the person made alone", async () => {
    const { ctx, member } = await organization();
    await createOrganization(member.user, {
      name: "Own",
      slug: `own-${crypto.randomUUID().slice(0, 8)}`,
    });
    expect(await refusal(ctx, member.user.id)).toBe("passwordResetElsewhere");
  });

  it("refuses plain members, oneself, strangers and the owner, but not a fellow administrator", async () => {
    const { ctx, member } = await organization();
    const admin = await addTestMember(ctx, "admin");
    const stranger = await createTestOrganization();
    expect(await refusal(member.ctx, admin.user.id)).toBe("forbidden");
    expect(await refusal(ctx, ctx.userId)).toBe("passwordResetOwn");
    expect(await refusal(admin.ctx, ctx.userId)).toBe("passwordResetOwner");
    expect(await refusal(ctx, stranger.ctx.userId)).toBe("notFound");
    expect(await refusal(ctx, admin.user.id)).toBe("allowed");
    await removeMember(ctx, { userId: member.user.id });
    expect(await refusal(ctx, member.user.id)).toBe("notFound");
  });

  it("lets a user manager reset nobody with more rights", async () => {
    const { ctx, member } = await organization();
    const top = (await listRoles(ctx)).find(({ parentRoleId }) => parentRoleId === null);
    const lower = await createRole(ctx, {
      name: "Assistant",
      parentRoleId: (await listRoles(ctx)).find(({ name }) => name === "Manager")?.id ?? "",
    });
    const manager = await addDelegate(ctx, { userManagement: true });
    const admin = await addTestMember(ctx, "admin");
    const designer = await addDelegate(ctx, { moduleCustomization: true });
    const reader = await addDelegate(ctx, { viewAllRecords: ["Leads"] });
    const peer = await addDelegate(ctx, { userManagement: true });
    const assistant = await addAccessTestMember(ctx, { role: lower.name });
    await setMemberAccess(ctx, { userId: member.user.id, roleId: top?.id });

    for (const higher of [admin, designer, reader, member])
      expect(await refusal(manager.ctx, higher.user.id)).toBe("passwordResetHigher");
    for (const equal of [peer, assistant])
      expect(await refusal(manager.ctx, equal.user.id)).toBe("allowed");
  });

  it("voids a link when its administrator leaves or the person rises above them", async () => {
    const { ctx, member } = await organization();
    const admin = await addTestMember(ctx, "admin");
    const left = await createAdminResetToken(admin.ctx, { userId: member.user.id });
    await removeMember(ctx, { userId: admin.user.id });
    await expectVoid(left.token);

    const manager = await addDelegate(ctx, { userManagement: true });
    const peer = await addAccessTestMember(ctx);
    const risen = await createAdminResetToken(manager.ctx, { userId: peer.user.id });
    const administrator = await addTestMember(ctx, "admin");
    const [profile] = await getDb()
      .select({ id: schema.memberAccess.profileId })
      .from(schema.memberAccess)
      .where(eq(schema.memberAccess.userId, administrator.user.id));
    await setMemberAccess(ctx, { userId: peer.user.id, profileId: profile?.id });
    await expectVoid(risen.token);
  });

  it("limits the links of an hour for a person and for an administrator", async () => {
    const { ctx, member } = await organization();
    for (let i = 0; i < ADMIN_RESET_LIMITS.person; i++)
      expect(await refusal(ctx, member.user.id)).toBe("allowed");
    expect(await refusal(ctx, member.user.id)).toBe("passwordResetTooMany");
    const later = new Date(Date.now() + HOUR + 1000);
    await createAdminResetToken(ctx, { userId: member.user.id }, later);

    const { ctx: busy } = await createTestOrganization();
    const people = [];
    for (let i = 0; i < 4; i++) people.push(await addAccessTestMember(busy));
    const answers = [];
    for (let i = 0; i <= ADMIN_RESET_LIMITS.administrator; i++)
      answers.push(await refusal(busy, people[i % 4]?.user.id ?? ""));
    expect(answers.filter((answer) => answer === "allowed")).toHaveLength(
      ADMIN_RESET_LIMITS.administrator,
    );
    expect(answers.at(-1)).toBe("passwordResetTooMany");
  });
});
