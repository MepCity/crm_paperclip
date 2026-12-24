"use server";

import {
  type HierarchyEffect,
  type HierarchySettings,
  previewHierarchy,
  saveHierarchy,
  setMemberAccess,
} from "@crm/core/access";
import { revalidatePath } from "next/cache";
import { getUiTranslations } from "@/i18n/request";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

export async function previewHierarchyAction(
  orgSlug: string,
  input: HierarchySettings,
): Promise<ActionState & { effect?: HierarchyEffect }> {
  const org = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(org, { admin: "userManagement" });
    return { status: "success", effect: await previewHierarchy(org, input) };
  } catch (error) {
    return actionErrorState(error);
  }
}

export async function saveHierarchyAction(
  orgSlug: string,
  input: HierarchySettings,
  agreed: number,
): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(org, { admin: "userManagement" });
    await saveHierarchy(org, input, agreed);
    await noteSettings(org, {
      area: "hierarchy",
      action: "updated",
      targetId: input.kind,
      targetName: (await getUiTranslations())(`settings.hierarchy.${input.kind}`),
    });
  } catch (error) {
    return actionErrorState(error);
  }
  revalidatePath(`/crm/${orgSlug}`, "layout");
  return { status: "success" };
}

export async function saveManagerAction(
  orgSlug: string,
  userId: string,
  reportsTo: string | null,
): Promise<ActionState> {
  const org = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(org, { admin: "userManagement" });
    const { name, email } = await setMemberAccess(org, { userId, reportsTo });
    await noteSettings(org, {
      ...{ area: "users", action: "updated", targetId: userId, targetName: name || email },
    });
  } catch (error) {
    return actionErrorState(error);
  }
  revalidatePath(`/crm/${orgSlug}/settings`, "layout");
  return { status: "success" };
}
