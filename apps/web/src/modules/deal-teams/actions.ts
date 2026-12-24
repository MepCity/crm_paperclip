"use server";

import type { OrgContext } from "@crm/core";
import { ConflictError, errorText } from "@crm/core/errors";
import {
  type DealTeamService,
  type DealTeamSettingsInput,
  type PreferredMember,
  SPLIT_KINDS,
} from "@crm/core/records/deal-team";
import { declareActionExempt, requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { getRecordService } from "@/lib/records";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";
import { forecasts } from "@/server/forecasts/service";

function teams(ctx: OrgContext): DealTeamService {
  const service = getRecordService(ctx).dealTeams;
  if (!service) throw new Error("Deal teams are not available.");
  return service;
}

/** Forecasts made of a split end only when somebody chooses another basis for them. */
async function assertForecastsKeep(ctx: OrgContext, splits: DealTeamSettingsInput["splits"]) {
  const used = await forecasts().splitInUse(ctx);
  if (used && !SPLIT_KINDS.some((split) => split === used && splits[split]))
    throw new ConflictError(
      errorText("dealTeamForecasts", "The forecasts use this split. Choose another basis first."),
    );
}

export async function saveTeamSelling(
  orgSlug: string,
  input: DealTeamSettingsInput,
  revision: number,
): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  await requireActionPermission(ctx, { admin: "moduleCustomization" });
  try {
    await assertForecastsKeep(ctx, input.splits);
    await teams(ctx).configure(input, revision);
    await noteSettings(ctx, {
      area: "deal_teams",
      action: revision === 0 ? "activated" : "updated",
    });
    return { status: "success" };
  } catch (error) {
    return actionErrorState(error);
  }
}

export async function switchTeamSelling(orgSlug: string, active: boolean): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  await requireActionPermission(ctx, { admin: "moduleCustomization" });
  try {
    if (active !== true) await assertForecastsKeep(ctx, { revenue: false, overlay: false });
    await teams(ctx).activate(active === true);
    await noteSettings(ctx, {
      area: "deal_teams",
      action: active === true ? "activated" : "deactivated",
    });
    return { status: "success" };
  } catch (error) {
    return actionErrorState(error);
  }
}

/** The caller's own team; nobody chooses one for somebody else. */
export async function savePreferredTeam(
  orgSlug: string,
  members: readonly PreferredMember[],
): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  declareActionExempt("memberOnly", "the service asks for the permission to manage deal teams");
  try {
    await teams(ctx).savePreferredTeam(members);
    return { status: "success" };
  } catch (error) {
    return actionErrorState(error);
  }
}
