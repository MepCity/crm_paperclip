"use server";

import type { CodeVersion, Widget } from "@crm/core/client-code/model";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getWidgets } from "@/lib/client-code";
import { answered, type Result } from "@/modules/functions/result";
import { noteSettings } from "@/server/audit-log/record";

export async function setWidgetActive(
  orgSlug: string,
  id: string,
  active: boolean,
): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const { name } = await getWidgets().setActive(ctx, id, active);
    await noteSettings(ctx, {
      area: "widgets",
      action: active ? "activated" : "deactivated",
      targetId: id,
      targetName: name,
    });
    return null;
  });
}

export async function deleteWidget(orgSlug: string, id: string): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const { name } = await getWidgets().remove(ctx, id);
    await noteSettings(ctx, {
      area: "widgets",
      action: "deleted",
      targetId: id,
      targetName: name,
    });
    return null;
  });
}

export async function loadWidgetVersions(
  orgSlug: string,
  id: string,
): Promise<Result<CodeVersion[]>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    return getWidgets().versions(ctx, id);
  });
}

export async function restoreWidget(
  orgSlug: string,
  id: string,
  version: number,
  revision: number,
): Promise<Result<Widget>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const saved = await getWidgets().restore(ctx, id, version, revision);
    await noteSettings(ctx, {
      area: "widgets",
      action: "restored",
      targetId: id,
      targetName: saved.name,
    });
    return saved;
  });
}
