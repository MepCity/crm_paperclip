"use server";

import type { OrgContext } from "@crm/core";
import {
  removeTeamMember,
  saveTeamProfile,
  setTeamMembers,
  type TeamProfile,
  type TeamProfileSettings,
} from "@crm/core/access";
import { requestLanguage } from "@/i18n/request";
import { declareActionExempt, requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { getMadeModules } from "@/lib/made-modules";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";
import { myRequests, type RequestSummary, sendRequest } from "@/server/team-modules/requests";

export type Answer<T> = { ok: true; value: T } | { ok: false; error: ActionState };

async function answer<T>(work: () => Promise<T>): Promise<Answer<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    return { ok: false, error: await actionErrorState(error) };
  }
}
const nameOf = async (ctx: OrgContext, module: string) =>
  (await getMadeModules(ctx).list()).find(({ apiName }) => apiName === module)?.plural ?? module;
const noted = async (ctx: OrgContext, module: string) =>
  noteSettings(ctx, {
    area: "modules_fields",
    action: "updated",
    module,
    targetId: module,
    targetName: await nameOf(ctx, module),
  });

export interface NewTeamModule {
  singular: string;
  plural: string;
  teamspaceId: string;
  folderId: string | null;
  fields: readonly unknown[];
}

export async function createTeamModule(
  orgSlug: string,
  input: NewTeamModule,
): Promise<Answer<string>> {
  const ctx = await requireOrgContext(orgSlug);
  return answer(async () => {
    await requireActionPermission(ctx, { admin: "createTeamModule" });
    const made = await getMadeModules(ctx).createTeam({
      ...input,
      language: await requestLanguage(),
    });
    await noteSettings(ctx, {
      area: "modules_fields",
      action: "created",
      module: made.apiName,
      targetId: made.apiName,
      targetName: made.plural,
    });
    return made.apiName;
  });
}

export async function updateTeamProfile(
  orgSlug: string,
  module: string,
  revision: number,
  profile: TeamProfile,
  settings: TeamProfileSettings,
) {
  declareActionExempt("memberOnly", "administrators of the team module; checked there");
  const ctx = await requireOrgContext(orgSlug);
  return answer(async () => {
    const saved = await saveTeamProfile(ctx, module, revision, profile, settings);
    await noted(ctx, module);
    return saved;
  });
}

export async function giveTeamProfile(
  orgSlug: string,
  module: string,
  userIds: readonly string[],
  profile: TeamProfile,
) {
  declareActionExempt("memberOnly", "administrators of the team module; checked there");
  const ctx = await requireOrgContext(orgSlug);
  return answer(async () => {
    await setTeamMembers(ctx, module, userIds, profile);
    await noted(ctx, module);
  });
}

export async function takeOutOfTeamModule(orgSlug: string, module: string, userId: string) {
  declareActionExempt("memberOnly", "administrators of the team module; checked there");
  const ctx = await requireOrgContext(orgSlug);
  return answer(async () => {
    // Whoever takes themselves out no longer sees the name afterwards.
    const targetName = await nameOf(ctx, module);
    await removeTeamMember(ctx, module, userId);
    await noteSettings(ctx, {
      area: "modules_fields",
      action: "updated",
      module,
      targetId: module,
      targetName,
    });
  });
}

export async function submitRequest(orgSlug: string, module: string, values: unknown) {
  declareActionExempt("memberOnly", "requesters of the team module; checked there");
  const ctx = await requireOrgContext(orgSlug);
  return answer(() => sendRequest(ctx, module, values));
}

export async function moreRequests(
  orgSlug: string,
  module: string,
  page: number,
): Promise<Answer<{ requests: RequestSummary[]; more: boolean }>> {
  declareActionExempt("memberOnly", "reads the person's own requests");
  const ctx = await requireOrgContext(orgSlug);
  return answer(() => myRequests(ctx, module, page));
}
