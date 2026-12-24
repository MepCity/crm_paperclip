"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import type { Teamspace, TeamspaceInput } from "@crm/core/teamspaces";
import { declareActionExempt, requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";
import { getTeamspaces } from "@/lib/teamspaces";
import { noteSettings } from "@/server/audit-log/record";

async function change(
  ctx: OrgContext,
  action: AuditAction,
  work: () => Promise<Pick<Teamspace, "id" | "name">>,
): Promise<ActionState> {
  try {
    const space = await work();
    await noteSettings(ctx, {
      area: "teamspaces",
      action,
      targetId: space.id,
      targetName: space.name || space.id,
    });
    return { status: "success" };
  } catch (error) {
    return actionErrorState(error);
  }
}

export async function createTeamspace(
  orgSlug: string,
  input: TeamspaceInput,
): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, "created", async () => {
    await requireActionPermission(ctx, { admin: "manageTeamspace" });
    return getTeamspaces().create(ctx, input);
  });
}

export async function updateTeamspace(
  orgSlug: string,
  existing: { id: string; revision: number },
  input: TeamspaceInput,
): Promise<ActionState> {
  declareActionExempt(
    "memberOnly",
    "the administrator of a teamspace may be any member; checked there",
  );
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, "updated", () =>
    getTeamspaces().update(ctx, existing.id, existing.revision, input),
  );
}

export async function deleteTeamspace(orgSlug: string, id: string): Promise<ActionState> {
  declareActionExempt(
    "memberOnly",
    "the administrator of a teamspace may be any member; checked there",
  );
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, "deleted", () => getTeamspaces().remove(ctx, id));
}

export async function reorderTeamspaces(
  orgSlug: string,
  ids: readonly string[],
): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, "reordered", async () => {
    await requireActionPermission(ctx, { admin: "manageTeamspace" });
    await getTeamspaces().reorder(ctx, ids);
    return { id: "order", name: "" };
  });
}

/** Opens a teamspace in the person's own menu. */
export async function chooseTeamspace(orgSlug: string, id: string): Promise<ActionState> {
  declareActionExempt("memberOnly", "chooses among the teamspaces this person can open");
  const ctx = await requireOrgContext(orgSlug);
  try {
    await getTeamspaces().choose(ctx, id);
    return { status: "success" };
  } catch (error) {
    return actionErrorState(error);
  }
}

/** "Do not show this tab again" on the introduction of Projects. */
export async function hideProjectsTab(orgSlug: string): Promise<ActionState> {
  declareActionExempt("memberOnly", "changes the person's own menu");
  const ctx = await requireOrgContext(orgSlug);
  try {
    await getTeamspaces().hideProjects(ctx);
    return { status: "success" };
  } catch (error) {
    return actionErrorState(error);
  }
}
