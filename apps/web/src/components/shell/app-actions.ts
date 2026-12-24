"use server";

import { userNameMap } from "@crm/core";
import { installApp, installedApps, removeApp } from "@crm/core/apps";
import type { AppId } from "@crm/core/apps/model";
import { english } from "@/i18n/catalogs";
import { declareActionExempt } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

/** The installed apps with the name of whoever added each. */
export async function listInstalledApps(orgSlug: string): Promise<{ id: AppId; by: string }[]> {
  declareActionExempt("memberOnly", "names the apps that every member sees in the app menu");
  const ctx = await requireOrgContext(orgSlug);
  const [apps, names] = [await installedApps(ctx), await userNameMap(ctx)];
  return apps.map(({ id, installedBy }) => ({ id, by: names.get(installedBy) ?? "" }));
}

async function change(
  orgSlug: string,
  app: AppId,
  action: "installed" | "uninstalled",
): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    const changed = await (action === "installed" ? installApp : removeApp)(ctx, app);
    if (changed)
      await noteSettings(ctx, {
        area: "apps",
        action,
        targetId: app,
        targetName: english.shell.appMenu.names[app],
      });
    return { status: "success" };
  } catch (error) {
    return actionErrorState(error);
  }
}

export async function installAppAction(orgSlug: string, app: AppId): Promise<ActionState> {
  declareActionExempt("memberOnly", "installApp refuses everybody but administrators");
  return change(orgSlug, app, "installed");
}

export async function removeAppAction(orgSlug: string, app: AppId): Promise<ActionState> {
  declareActionExempt("memberOnly", "removeApp refuses everybody but administrators");
  return change(orgSlug, app, "uninstalled");
}
