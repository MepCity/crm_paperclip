"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import type { HomePage, HomePageInput } from "@crm/core/home-pages";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { getHomePages } from "@/lib/home-pages";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

async function change(
  ctx: OrgContext,
  action: AuditAction,
  work: () => Promise<HomePage>,
): Promise<ActionState> {
  try {
    const page = await work();
    await noteSettings(ctx, {
      area: "home_pages",
      action,
      targetId: page.id,
      targetName: page.name,
    });
    return { status: "success" };
  } catch (error) {
    return actionErrorState(error);
  }
}

export async function saveHomePage(
  orgSlug: string,
  input: HomePageInput,
  existing?: { id: string; revision: number },
): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, existing ? "updated" : "created", async () => {
    await requireActionPermission(ctx, { admin: "customizeHome" });
    return existing
      ? getHomePages().update(ctx, existing.id, existing.revision, input)
      : getHomePages().create(ctx, input);
  });
}

/** Puts the components of a shared page in the order of `ids`; everything else stays. */
export async function reorderHomePage(
  orgSlug: string,
  id: string,
  ids: readonly string[],
): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, "updated", async () => {
    await requireActionPermission(ctx, { admin: "customizeHome" });
    const page = await getHomePages().get(ctx, id);
    const place = (item: string) => (ids.includes(item) ? ids.indexOf(item) : ids.length);
    const components = [...page.components].sort((a, b) => place(a.id) - place(b.id));
    return getHomePages().update(ctx, id, page.revision, {
      name: page.name,
      description: page.description,
      subjects: page.subjects,
      components,
    });
  });
}

export async function setHomePageEnabled(
  orgSlug: string,
  id: string,
  enabled: boolean,
): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, enabled ? "activated" : "deactivated", async () => {
    await requireActionPermission(ctx, { admin: "customizeHome" });
    return getHomePages().setEnabled(ctx, id, enabled);
  });
}

export async function deleteHomePage(orgSlug: string, id: string): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, "deleted", async () => {
    await requireActionPermission(ctx, { admin: "customizeHome" });
    return getHomePages().remove(ctx, id);
  });
}
