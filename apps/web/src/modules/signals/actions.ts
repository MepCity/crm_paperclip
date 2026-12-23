"use server";

import type {
  SignalDefinition,
  SignalDefinitionInput,
  SignalSetting,
} from "@crm/core/signals/model";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getSignals } from "@/lib/signals";
import { answered, type Result } from "@/modules/functions/result";
import { noteSettings } from "@/server/audit-log/record";

export async function saveSignalSettings(
  orgSlug: string,
  settings: SignalSetting[],
): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    for (const { before, after, name } of await getSignals().saveSettings(ctx, settings))
      await noteSettings(ctx, {
        area: "signals",
        action:
          before.enabled === after.enabled
            ? "updated"
            : after.enabled
              ? "activated"
              : "deactivated",
        targetId: after.source,
        targetName: name,
      });
    return null;
  });
}

export async function saveSignalDefinition(
  orgSlug: string,
  input: SignalDefinitionInput,
  id?: string,
): Promise<Result<SignalDefinition>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const saved = id
      ? await getSignals().updateDefinition(ctx, id, input)
      : await getSignals().createDefinition(ctx, input);
    await noteSettings(ctx, {
      area: "signals",
      action: id ? "updated" : "created",
      targetId: saved.id,
      targetName: saved.label,
    });
    return saved;
  });
}

export async function removeSignalDefinition(orgSlug: string, id: string): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const gone = await getSignals().deleteDefinition(ctx, id);
    await noteSettings(ctx, {
      area: "signals",
      action: "deleted",
      targetId: gone.id,
      targetName: gone.label,
    });
    return null;
  });
}
