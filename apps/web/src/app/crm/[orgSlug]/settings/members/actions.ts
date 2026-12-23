"use server";

import {
  changeMemberRole,
  createAdminResetToken,
  createInvitation,
  listMembers,
  type OrgContext,
  type OrgRole,
  parseEnv,
  passwordResetLink,
  removeMember,
  revokeInvitation,
} from "@crm/core";
import { isAppError } from "@crm/core/errors";
import { removeSecondFactor } from "@crm/core/security";
import { revalidatePath } from "next/cache";
import type { InvitationActionState } from "@/components/members/invitation-state";
import type { ResetLinkState } from "@/components/members/reset-password-button";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

function readField(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

function readChoice(formData: FormData, name: string): string | undefined {
  const value = readField(formData, name);
  return value && value !== "default" ? value : undefined;
}

function readRole(formData: FormData): OrgRole {
  return readField(formData, "role") as OrgRole;
}

async function member(org: OrgContext, userId: string) {
  const found = (await listMembers(org)).find((row) => row.userId === userId);
  return { targetId: userId, targetName: found?.name || found?.email };
}

function revalidateMembers(orgSlug: string) {
  revalidatePath(`/crm/${orgSlug}/settings/users`);
  revalidatePath(`/crm/${orgSlug}/settings/activate-users`);
}

function invitationLink(token: string): string {
  return new URL(`/invite/${encodeURIComponent(token)}`, parseEnv(process.env).APP_URL).toString();
}

export async function changeMemberRoleAction(
  orgSlug: string,
  userId: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(org, { admin: "userManagement" });
    await changeMemberRole(org, { userId, role: readRole(formData) });
    await noteSettings(org, { area: "users", action: "updated", ...(await member(org, userId)) });
  } catch (error) {
    return await actionErrorState(error);
  }
  revalidateMembers(orgSlug);
  return { status: "success" };
}

export async function removeMemberAction(
  orgSlug: string,
  userId: string,
  _previous: ActionState,
  _formData: FormData,
): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(org, { admin: "userManagement" });
    const removed = await member(org, userId);
    await removeMember(org, { userId });
    await noteSettings(org, { area: "users", action: "deleted", ...removed });
  } catch (error) {
    // Never fail silently: an unexpected refusal (a database constraint) is still reported.
    if (!isAppError(error)) console.error("Removing a member failed", error);
    return await actionErrorState(error);
  }
  revalidateMembers(orgSlug);
  return { status: "success" };
}

export async function createInvitationAction(
  orgSlug: string,
  _previous: InvitationActionState,
  formData: FormData,
): Promise<InvitationActionState> {
  const org = await requireOrgContext(orgSlug);
  let token: string;
  try {
    await requireActionPermission(org, { admin: "userManagement" });
    const created = await createInvitation(org, {
      email: readField(formData, "email"),
      role: readRole(formData),
      profileId: readChoice(formData, "profileId"),
      roleId: readChoice(formData, "accessRoleId"),
    });
    token = created.token;
    await noteSettings(org, {
      area: "users",
      action: "created",
      targetId: created.invitation.id,
      targetName: created.invitation.email,
    });
  } catch (error) {
    const state = await actionErrorState(error);
    if (state.status !== "error") throw new Error("Expected an error state");
    return state;
  }
  revalidateMembers(orgSlug);
  return { status: "success", inviteUrl: invitationLink(token) };
}

export async function revokeInvitationAction(
  orgSlug: string,
  invitationId: string,
  _previous: ActionState,
  _formData: FormData,
): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(org, { admin: "userManagement" });
    await revokeInvitation(org, { invitationId });
    await noteSettings(org, { area: "users", action: "deleted", targetId: invitationId });
  } catch (error) {
    return await actionErrorState(error);
  }
  revalidateMembers(orgSlug);
  return { status: "success" };
}

/** The answer is the only place the link ever appears; the service writes the audit entry. */
export async function createPasswordResetLinkAction(
  orgSlug: string,
  userId: string,
): Promise<ResetLinkState> {
  const org = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(org, { admin: "userManagement" });
    const { token } = await createAdminResetToken(org, { userId });
    return {
      status: "success",
      resetUrl: passwordResetLink(parseEnv(process.env).APP_URL, token),
    };
  } catch (error) {
    const state = await actionErrorState(error);
    if (state.status !== "error") throw new Error("Expected an error state");
    return { status: "error", message: state.message };
  }
}

/** For somebody who lost the phone and the recovery codes; the service writes the audit entry. */
export async function removeSecondFactorAction(
  orgSlug: string,
  userId: string,
): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(org, { admin: "userManagement" });
    await removeSecondFactor(org, { userId });
  } catch (error) {
    return await actionErrorState(error);
  }
  revalidateMembers(orgSlug);
  return { status: "success" };
}
