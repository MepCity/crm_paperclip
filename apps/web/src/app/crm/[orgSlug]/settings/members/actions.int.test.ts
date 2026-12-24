import {
  acceptInvitation,
  createInvitation,
  getDb,
  listInvitations,
  listMembers,
  requireOrgContext,
} from "@crm/core";
import { listRoles } from "@crm/core/access";
import { removeApp } from "@crm/core/apps";
import {
  addAccessTestMember,
  addTestMember,
  createTestOrganization,
  installTestApps,
} from "@crm/core/testing";
import { eq, schema } from "@crm/db";
import { describe, expect, it, vi } from "vitest";
import { getRecordService } from "@/lib/records";
import { getRecycleBinService } from "@/lib/recycle-bin";
import {
  createInvitationAction,
  createPasswordResetLinkAction,
  removeMemberAction,
} from "./actions";

const requestHeaders = vi.hoisted(() => ({ current: new Headers() }));

vi.mock("next/headers", () => ({
  headers: async () => requestHeaders.current,
}));

vi.mock("next/cache", () => ({
  revalidatePath: () => undefined,
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

describe("members actions", () => {
  it("rejects a member who invites or removes someone directly, and leaves data unchanged", async () => {
    const { org, ctx, admin } = await createTestOrganization();
    const member = await addTestMember(ctx, "member");
    requestHeaders.current = new Headers(member.headers);
    const membersBefore = await listMembers(ctx);
    const invitationsBefore = await listInvitations(ctx);

    const invite = new FormData();
    invite.set("email", `extra-${crypto.randomUUID()}@example.test`);
    invite.set("role", "member");
    await expect(createInvitationAction(org.slug, { status: "idle" }, invite)).resolves.toEqual({
      status: "error",
      message: "You do not have permission to do this.",
    });

    await expect(
      removeMemberAction(org.slug, admin.user.id, { status: "idle" }, new FormData()),
    ).resolves.toEqual({
      status: "error",
      message: "You do not have permission to do this.",
    });

    expect(await listMembers(ctx)).toEqual(membersBefore);
    expect(await listInvitations(ctx)).toEqual(invitationsBefore);
  });

  it("gives a reset link to an administrator and refuses a member in their own language", async () => {
    const { org, ctx, admin } = await createTestOrganization();
    const member = await addTestMember(ctx, "member");
    requestHeaders.current = new Headers(admin.headers);
    const created = await createPasswordResetLinkAction(org.slug, member.user.id);
    expect(created).toEqual({
      status: "success",
      resetUrl: expect.stringMatching(/^https?:\/\/[^/]+\/reset-password#t=[\w-]{43}$/),
    });

    await getDb()
      .update(schema.users)
      .set({ uiLanguage: "tr" })
      .where(eq(schema.users.id, admin.user.id));
    await expect(createPasswordResetLinkAction(org.slug, admin.user.id)).resolves.toEqual({
      status: "error",
      message: "Kendiniz için sıfırlama bağlantısı oluşturamazsınız.",
    });

    requestHeaders.current = new Headers(member.headers);
    await expect(createPasswordResetLinkAction(org.slug, admin.user.id)).resolves.toEqual({
      status: "error",
      message: "You do not have permission to do this.",
    });
  });

  it("does not give the deals of a team back to somebody who left and was invited again", async () => {
    const { org, ctx, admin } = await createTestOrganization();
    const { user, headers } = await addAccessTestMember(ctx, { role: "Manager" });
    const records = getRecordService(ctx);
    const teams = records.dealTeams;
    if (!teams) throw new Error("No deal teams");
    const settings = await teams.configure(
      {
        layoutIds: ["Deals:layout:default"],
        roles: [{ name: "Engineer", active: true, revenue: 25, overlay: 0 }],
        ...{ preferred: false, splits: { revenue: true, overlay: false } },
      },
      0,
    );
    const role = settings.roles[0]?.id ?? "";
    const account = await records.create("Accounts", { Account_Name: "Port" });
    const { id } = await records.create("Deals", {
      ...{ Deal_Name: "Harbour", Stage: "Qualification", Closing_Date: "2027-01-01" },
      ...{ Account_Name: { module: "Accounts", id: account.id }, Amount: 100 },
    } as never);
    const member = { user: user.id, role, access: "read_write" as const };
    await teams.add(id, [member]);
    const reads = async () => {
      const who = await requireOrgContext(headers, org.slug);
      return getRecordService(who)
        .get("Deals", id)
        .then(
          () => true,
          () => false,
        );
    };
    expect(await reads()).toBe(true);

    requestHeaders.current = new Headers(admin.headers);
    await expect(
      removeMemberAction(org.slug, user.id, { status: "idle" }, new FormData()),
    ).resolves.toEqual({ status: "success" });
    // Below everybody else, so that nothing but the team opens the deal.
    const roleId = (await listRoles(ctx)).find(({ name }) => name === "Manager")?.id;
    const { token } = await createInvitation(ctx, { email: user.email, role: "member", roleId });
    await acceptInvitation(user, { token });
    expect(await reads()).toBe(false);
    // The share stays, and somebody can open the deal to them again.
    const line = async () =>
      (await getRecordService(ctx).dealTeams?.of(id))?.lines.find((item) => item.user === user.id);
    expect(await line()).toMatchObject({ access: "none", percent: 25, amount: 25 });
    await getRecordService(ctx).dealTeams?.change(id, member);
    expect(await line()).toMatchObject({ access: "read_write", percent: 25 });
    expect(await reads()).toBe(true);
  });

  it("ends the memberships of projects, also deleted ones, for somebody who is invited again", async () => {
    const { org, ctx, admin } = await createTestOrganization();
    await installTestApps(ctx, "projects");
    const { user, headers } = await addAccessTestMember(ctx, { role: "Manager" });
    const records = getRecordService(ctx);
    const project = await records.create("Projects", {
      ...{ Project_Name: "Roof", Members: [user.id, admin.user.id] },
    } as never);
    const binned = await records.create("Projects", {
      ...{ Project_Name: "Cellar", Members: [user.id] },
    } as never);
    const reads = async () => {
      const who = getRecordService(await requireOrgContext(headers, org.slug));
      const asked = [
        ["Projects", project.id],
        ["Projects", binned.id],
      ] as const;
      return Promise.all(
        asked.map(([module, id]) =>
          who.get(module, id).then(
            () => true,
            () => false,
          ),
        ),
      );
    };
    expect(await reads()).toEqual([true, true]);
    await records.delete("Projects", [binned.id]);
    // Also while the organization has the app removed, whose records stay (ADR 0059).
    await removeApp(ctx, "projects");

    requestHeaders.current = new Headers(admin.headers);
    await expect(
      removeMemberAction(org.slug, user.id, { status: "idle" }, new FormData()),
    ).resolves.toEqual({ status: "success" });
    const roleId = (await listRoles(ctx)).find(({ name }) => name === "Manager")?.id;
    const { token } = await createInvitation(ctx, { email: user.email, role: "member", roleId });
    await acceptInvitation(user, { token });
    await installTestApps(ctx, "projects");
    const bin = getRecycleBinService(ctx);
    await bin.restore((await bin.list()).entries.map(({ id }) => id));
    expect(await reads()).toEqual([false, false]);
    // A colleague who stayed keeps theirs, and chooses the person again.
    const again = getRecordService(ctx);
    expect((await again.get("Projects", project.id)).fields.Members).toEqual([admin.user.id]);
    await again.update("Projects", project.id, { Members: [admin.user.id, user.id] } as never);
    expect(await reads()).toEqual([true, false]);
  });

  it("does not give a shared record back to somebody who left and was invited again", async () => {
    const { org, ctx, admin } = await createTestOrganization();
    const { user, headers } = await addAccessTestMember(ctx, { role: "Manager" });
    const records = getRecordService(ctx);
    const { id } = await records.create("Accounts", { Account_Name: "Port" });
    await records.sharing.save("Accounts", id, {
      ...{ type: "private", revision: null },
      members: [{ kind: "user", id: user.id, level: "read_write", related: false }],
    });
    const reads = async () => {
      const who = await requireOrgContext(headers, org.slug);
      return getRecordService(who)
        .get("Accounts", id)
        .then(
          () => true,
          () => false,
        );
    };
    expect(await reads()).toBe(true);
    requestHeaders.current = new Headers(admin.headers);
    await expect(
      removeMemberAction(org.slug, user.id, { status: "idle" }, new FormData()),
    ).resolves.toEqual({ status: "success" });
    const roleId = (await listRoles(ctx)).find(({ name }) => name === "Manager")?.id;
    const { token } = await createInvitation(ctx, { email: user.email, role: "member", roleId });
    await acceptInvitation(user, { token });
    expect(await reads()).toBe(false);
    expect((await getRecordService(ctx).sharing.info("Accounts", id)).type).toBeNull();
  });
});
