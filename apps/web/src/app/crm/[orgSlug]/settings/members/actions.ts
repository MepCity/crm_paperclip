"use server";

import {
  changeMemberRole,
  createAdminResetToken,
  createInvitation,
  getOrganizationTimeZone,
  getPersonalSettings,
  listMembers,
  type OrgContext,
  type OrgRole,
  parseEnv,
  passwordResetLink,
  personalFormatOf,
  removeMember,
  revokeInvitation,
  storedNames,
} from "@crm/core";
import { releaseContentBlobs } from "@crm/core/attachments";
import { isAppError } from "@crm/core/errors";
import { withPersonalFormat } from "@crm/core/format";
import { removeSecondFactor } from "@crm/core/security";
import { revalidatePath } from "next/cache";
import type { InvitationActionState } from "@/components/members/invitation-state";
import type { ResetLinkState } from "@/components/members/reset-password-button";
import { getUiTranslations } from "@/i18n/request";
import { resolveLanguage } from "@/i18n/resolve-language";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { loadOrganizationFormat } from "@/lib/format-settings";
import { leaveRecords } from "@/lib/records";
import { requireOrgContext } from "@/lib/session";
import { getTeamspaces } from "@/lib/teamspaces";
import type { UserDetails } from "@/modules/settings-access/users-screen";
import { noteSettings } from "@/server/audit-log/record";
import { blobs } from "@/server/documents/service";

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
  const found = (await listMembers(storedNames(org))).find((row) => row.userId === userId);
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
  formData: FormData,
): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  let cancelled = 0;
  try {
    await requireActionPermission(org, { admin: "userManagement" });
    const removed = await member(org, userId);
    const mail = await removeMember(org, {
      userId,
      reportsTo: readField(formData, "reportsTo") || null,
    });
    cancelled = mail.cancelled;
    await leaveRecords(org, userId);
    await noteSettings(org, { area: "users", action: "deleted", ...removed });
    // The member is gone; files that could not be deleted are no reason to say otherwise.
    await releaseContentBlobs(org, blobs, mail.files).catch((error: unknown) =>
      console.error("Deleting the files of a removed member's mail failed", error),
    );
  } catch (error) {
    // Never fail silently: an unexpected refusal (a database constraint) is still reported.
    if (!isAppError(error)) console.error("Removing a member failed", error);
    return await actionErrorState(error);
  }
  revalidateMembers(orgSlug);
  if (!cancelled) return { status: "success" };
  const t = await getUiTranslations();
  return { status: "success", message: t("access.members.mailCancelled", { count: cancelled }) };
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

/** What the page shows of one member beyond the list; null for whoever may not see it. */
export async function loadUserDetailsAction(
  orgSlug: string,
  userId: string,
): Promise<UserDetails | null> {
  const org = await requireOrgContext(orgSlug);
  try {
    if (userId !== org.userId) await requireActionPermission(org, { admin: "userManagement" });
    const settings = await getPersonalSettings(org, userId);
    const { spaces } = await getTeamspaces().mine({ ...org, userId });
    const personal = personalFormatOf({ ...settings.format, ...settings.names });
    const organization = await loadOrganizationFormat(await getOrganizationTimeZone(org.orgId));
    return {
      settings,
      teamspaces: spaces.map(({ id, name }) => ({ id, name })),
      language: resolveLanguage(settings.language),
      nameOrder: personal.nameOrder ?? "salutation-first-last",
      format: {
        ...withPersonalFormat(organization, personal),
        ...(settings.format.timeZone ? { timeZone: settings.format.timeZone } : {}),
      },
    };
  } catch (error) {
    if (isAppError(error)) return null;
    throw error;
  }
}
