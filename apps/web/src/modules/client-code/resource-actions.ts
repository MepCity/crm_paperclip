"use server";

import type { CodeVersion, StaticResource } from "@crm/core/client-code/model";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getStaticResources } from "@/lib/client-code";
import { answered, type Result } from "@/modules/functions/result";
import { noteSettings } from "@/server/audit-log/record";

export async function deleteResource(orgSlug: string, id: string): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const gone = await getStaticResources().remove(ctx, id);
    await noteSettings(ctx, {
      area: "static_resources",
      action: "deleted",
      targetId: id,
      targetName: gone.name,
    });
    return null;
  });
}

export async function loadResourceVersions(
  orgSlug: string,
  id: string,
): Promise<Result<CodeVersion[]>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    return getStaticResources().versions(ctx, id);
  });
}

export async function restoreResource(
  orgSlug: string,
  id: string,
  version: number,
  revision: number,
): Promise<Result<StaticResource>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const saved = await getStaticResources().restore(ctx, id, version, revision);
    await noteSettings(ctx, {
      area: "static_resources",
      action: "restored",
      targetId: id,
      targetName: saved.name,
    });
    return saved;
  });
}
