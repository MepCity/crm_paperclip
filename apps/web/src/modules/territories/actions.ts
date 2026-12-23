"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import type { TerritoryInput, TerritorySwitches } from "@crm/core/records/territories";
import type { TerritoryService } from "@crm/core/records/territory-service";
import { accessName } from "@/i18n/access-names";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { pageTranslations } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { territories } from "@/lib/territories";
import { noteSettings } from "@/server/audit-log/record";
import { forecasts } from "@/server/forecasts/service";

export type SaveResult =
  | Exclude<ActionState, { status: "success" }>
  | { status: "success"; id?: string };

async function change(
  ctx: OrgContext,
  action: AuditAction,
  work: (service: TerritoryService) => Promise<{ id: string; name: string } | null>,
  service = territories(ctx),
): Promise<SaveResult> {
  try {
    const target = await work(service);
    await noteSettings(ctx, {
      area: "territories",
      action,
      ...(target ? { targetId: target.id, targetName: target.name } : {}),
    });
    return { status: "success", ...(target ? { id: target.id } : {}) };
  } catch (error) {
    return (await actionErrorState(error)) as SaveResult;
  }
}

export async function startTerritories(
  orgSlug: string,
  basis: "scratch" | "roles",
): Promise<SaveResult> {
  const ctx = await requireOrgContext(orgSlug);
  await requireActionPermission(ctx, { admin: "userManagement" });
  const t = await pageTranslations();
  return change(
    ctx,
    "activated",
    async (service) => {
      await service.start(basis === "roles" ? "roles" : "scratch");
      return null;
    },
    territories(ctx, (name) => accessName(name, t)),
  );
}

export async function switchTerritories(orgSlug: string, active: boolean): Promise<SaveResult> {
  const ctx = await requireOrgContext(orgSlug);
  await requireActionPermission(ctx, { admin: "userManagement" });
  return change(ctx, active === true ? "activated" : "deactivated", async (service) => {
    await service.activate(active === true);
    // The structure stays; forecasts made by it end with it.
    if (active !== true) await forecasts().endTerritories(ctx);
    return null;
  });
}

export async function switchTerritoryRules(
  orgSlug: string,
  switches: TerritorySwitches,
): Promise<SaveResult> {
  const ctx = await requireOrgContext(orgSlug);
  await requireActionPermission(ctx, { admin: "userManagement" });
  return change(ctx, "updated", async (service) => {
    await service.switchRules(switches);
    return null;
  });
}

export async function saveTerritory(
  orgSlug: string,
  input: TerritoryInput,
  existing?: { id: string; revision: number },
): Promise<SaveResult> {
  const ctx = await requireOrgContext(orgSlug);
  await requireActionPermission(ctx, { admin: "userManagement" });
  return change(ctx, existing ? "updated" : "created", (service) => service.save(input, existing));
}

export async function deleteTerritory(
  orgSlug: string,
  id: string,
  parentId: string | null,
): Promise<SaveResult> {
  const ctx = await requireOrgContext(orgSlug);
  await requireActionPermission(ctx, { admin: "userManagement" });
  return change(ctx, "deleted", (service) => service.remove(id, parentId));
}

export async function runTerritoryRules(orgSlug: string): Promise<SaveResult> {
  const ctx = await requireOrgContext(orgSlug);
  await requireActionPermission(ctx, { admin: "userManagement" });
  return change(ctx, "updated", async (service) => {
    await service.run();
    return null;
  });
}
