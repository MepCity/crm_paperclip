"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import { type Framing, siteFraming, type WebTab, type WebTabInput } from "@crm/core/web-tabs";
import { declareActionExempt, requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";
import { appOrigin, getWebTabs } from "@/lib/web-tabs";
import { noteSettings } from "@/server/audit-log/record";

async function change(
  ctx: OrgContext,
  action: AuditAction,
  work: () => Promise<WebTab>,
): Promise<ActionState> {
  try {
    const tab = await work();
    await noteSettings(ctx, {
      area: "web_tabs",
      action,
      targetId: tab.id,
      targetName: tab.name,
    });
    return { status: "success" };
  } catch (error) {
    return actionErrorState(error);
  }
}

export async function saveWebTab(
  orgSlug: string,
  input: WebTabInput,
  existing?: { id: string; revision: number },
): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, existing ? "updated" : "created", async () => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    return existing
      ? getWebTabs().update(ctx, existing.id, existing.revision, input)
      : getWebTabs().create(ctx, input);
  });
}

export async function deleteWebTab(orgSlug: string, id: string): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, "deleted", async () => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    return getWebTabs().remove(ctx, id);
  });
}

/** Asks the site of a tab whether it may be shown inside our page. Nobody's values are sent. */
export async function askFraming(orgSlug: string, id: string): Promise<Framing> {
  declareActionExempt("memberOnly", "the web tab checks the profile of the reader itself");
  const ctx = await requireOrgContext(orgSlug);
  // Nothing is asked in the name of a sandbox.
  if (ctx.sandboxOf) return "unknown";
  try {
    return await siteFraming(await getWebTabs().bareAddress(ctx, id), appOrigin());
  } catch {
    return "unknown";
  }
}
