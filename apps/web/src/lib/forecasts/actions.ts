"use server";

import type { OrgContext } from "@crm/core";
import type { ForecastEffect, ForecastInput, ForecastSettingsInput } from "@crm/core/forecasts";
import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { RoutePermission } from "@/lib/access/route-permission";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { moduleTabPath } from "@/lib/crm-paths";
import { requireOrgContext } from "@/lib/session";
import type { ForecastResult } from "@/modules/forecasts/port";
import { noteSettings } from "@/server/audit-log/record";
import { forecasts } from "@/server/forecasts/service";

const VIEW: RoutePermission = { feature: "forecasts", action: "view" };
const ADMIN: RoutePermission = { admin: "userManagement" };

async function act<T>(
  orgSlug: string,
  permit: (ctx: OrgContext) => Promise<void>,
  work: (ctx: OrgContext) => Promise<T>,
): Promise<ForecastResult<T>> {
  const ctx = await requireOrgContext(orgSlug);
  let value: T;
  try {
    await permit(ctx);
    value = await work(ctx);
  } catch (error) {
    return (await actionErrorState(error)) as Extract<ActionState, { status: "error" }>;
  }
  revalidatePath(moduleTabPath(orgSlug, "Forecasts"), "layout");
  return { status: "success", value };
}

export async function previewForecastSettings(orgSlug: string, input: ForecastSettingsInput) {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, ADMIN),
    (ctx) => forecasts().previewSettings(ctx, input),
  );
}

export async function saveForecastSettings(
  orgSlug: string,
  input: ForecastSettingsInput,
  agreed: ForecastEffect,
) {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, ADMIN),
    async (ctx) => {
      await forecasts().saveSettings(ctx, input, agreed);
      await noteSettings(ctx, { area: "forecasts", action: "updated" });
    },
  );
}

/** Who may do what is decided per forecast by the service: it knows the hierarchy. */
export async function createForecast(orgSlug: string, input: ForecastInput) {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, VIEW),
    (ctx) => forecasts().create(ctx, input),
  );
}

export async function updateForecast(
  orgSlug: string,
  id: string,
  input: Pick<ForecastInput, "name" | "criteria">,
) {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, VIEW),
    (ctx) => forecasts().update(ctx, id, input),
  );
}

export async function deleteForecast(orgSlug: string, id: string) {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, VIEW),
    (ctx) => forecasts().remove(ctx, id),
  );
}

export async function saveForecastTargets(
  orgSlug: string,
  id: string,
  targets: Record<string, number | null>,
) {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, VIEW),
    (ctx) => forecasts().setTargets(ctx, id, targets),
  );
}

export async function lockForecastTargets(orgSlug: string, id: string, locked: boolean) {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, VIEW),
    (ctx) => forecasts().setLocked(ctx, id, locked),
  );
}

export async function proposeForecastTarget(
  orgSlug: string,
  id: string,
  value: number,
  node?: string,
) {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, VIEW),
    (ctx) => forecasts().proposeTarget(ctx, id, value, node),
  );
}

export async function decideForecastTarget(
  orgSlug: string,
  id: string,
  input: { node: string; approve: boolean; proposed: number },
) {
  return act(
    orgSlug,
    (ctx) => requireActionPermission(ctx, VIEW),
    (ctx) => forecasts().decideTarget(ctx, id, input),
  );
}
