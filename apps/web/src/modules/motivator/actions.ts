"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import type { ChannelView, KpiView, MotivatorSetup } from "@crm/core/motivator";
import type {
  ChannelInput,
  GameInput,
  KpiInput,
  TargetInput,
  TargetUnit,
  TeamInput,
} from "@crm/core/motivator/model";
import { declareActionExempt, requireActionPermission } from "@/lib/access/action-guard";
import { answered, type Result } from "@/modules/functions/result";
import { noteSettings } from "@/server/audit-log/record";
import { motivator } from "@/server/motivator";

/** One change by an administrator of the area; answers with the page as it is afterwards. */
const changed = (
  orgSlug: string,
  action: AuditAction,
  work: (ctx: OrgContext) => Promise<{ id: string; name: string } | undefined>,
): Promise<Result<MotivatorSetup>> =>
  answered(orgSlug, async (ctx) => {
    const target = await work(ctx);
    await noteSettings(ctx, {
      area: "motivator",
      action,
      ...(target ? { targetId: target.id, targetName: target.name } : {}),
    });
    return motivator().setup(ctx);
  });

export async function setEnabled(
  orgSlug: string,
  enabled: boolean,
): Promise<Result<MotivatorSetup>> {
  return changed(orgSlug, enabled ? "activated" : "deactivated", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageMotivator" });
    await motivator().setEnabled(ctx, enabled);
    return undefined;
  });
}

export async function saveKpi(
  orgSlug: string,
  id: string | null,
  input: KpiInput,
): Promise<Result<MotivatorSetup>> {
  return changed(orgSlug, id ? "updated" : "created", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageMotivator" });
    return { id: await motivator().saveKpi(ctx, id, input), name: input.name };
  });
}

export async function saveTarget(
  orgSlug: string,
  id: string | null,
  input: TargetInput,
): Promise<Result<MotivatorSetup>> {
  return changed(orgSlug, id ? "updated" : "created", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageMotivator" });
    return { id: await motivator().saveTarget(ctx, id, input), name: input.name };
  });
}

export async function saveTeam(
  orgSlug: string,
  id: string | null,
  input: TeamInput,
): Promise<Result<MotivatorSetup>> {
  return changed(orgSlug, id ? "updated" : "created", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageMotivator" });
    return { id: await motivator().saveTeam(ctx, id, input), name: input.name };
  });
}

export async function saveGame(
  orgSlug: string,
  id: string | null,
  input: GameInput,
): Promise<Result<MotivatorSetup>> {
  return changed(orgSlug, id ? "updated" : "created", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageMotivator" });
    return { id: await motivator().saveGame(ctx, id, input), name: input.name };
  });
}

export async function saveChannel(
  orgSlug: string,
  id: string | null,
  input: ChannelInput,
): Promise<Result<MotivatorSetup>> {
  return changed(orgSlug, id ? "updated" : "created", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageMotivator" });
    return { id: await motivator().saveChannel(ctx, id, input), name: input.name };
  });
}

/** The numbers of a channel as they are now, for the screen that shows it. */
export async function loadChannel(orgSlug: string, id: string): Promise<Result<ChannelView>> {
  declareActionExempt("memberOnly", "The service answers only whom the channel is shared with.");
  return answered(orgSlug, (ctx) => motivator().channel(ctx, id));
}

export async function endGame(orgSlug: string, id: string): Promise<Result<MotivatorSetup>> {
  return changed(orgSlug, "updated", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageMotivator" });
    return { id, name: await motivator().endGame(ctx, id) };
  });
}

export async function remove(
  orgSlug: string,
  kind: "kpi" | "target" | "team" | "game" | "channel",
  id: string,
): Promise<Result<MotivatorSetup>> {
  return changed(orgSlug, "deleted", async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageMotivator" });
    const service = motivator();
    const work = {
      kpi: service.removeKpi,
      target: service.removeTarget,
      team: service.removeTeam,
      game: service.removeGame,
      channel: service.removeChannel,
    }[kind];
    return { id, name: await work(ctx, id) };
  });
}

export async function loadKpiView(
  orgSlug: string,
  id: string,
  unit: TargetUnit,
): Promise<Result<KpiView>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageMotivator" });
    return motivator().kpiView(ctx, id, unit);
  });
}
