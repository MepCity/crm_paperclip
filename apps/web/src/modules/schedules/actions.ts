"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import type { ScheduleInput, StoredSchedule } from "@crm/core/functions/model";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getFunctionSchedules } from "@/lib/functions";
import { answered, type Result } from "@/modules/functions/result";
import { noteSettings } from "@/server/audit-log/record";

const note = (ctx: OrgContext, action: AuditAction, { id, name }: { id: string; name: string }) =>
  noteSettings(ctx, { area: "schedules", action, targetId: id, targetName: name });

export async function saveSchedule(
  orgSlug: string,
  input: ScheduleInput,
  existing?: { id: string; revision: number },
): Promise<Result<StoredSchedule>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const saved = await getFunctionSchedules().save(ctx, input, existing);
    await note(ctx, existing ? "updated" : "created", saved);
    return saved;
  });
}

export async function setScheduleActive(
  orgSlug: string,
  id: string,
  active: boolean,
): Promise<Result<StoredSchedule>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const saved = await getFunctionSchedules().setActive(ctx, id, active);
    await note(ctx, active ? "activated" : "deactivated", saved);
    return saved;
  });
}

export async function deleteSchedule(orgSlug: string, id: string): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const gone = await getFunctionSchedules().get(ctx, id);
    await getFunctionSchedules().remove(ctx, id);
    await note(ctx, "deleted", gone);
    return null;
  });
}
