"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import type { BackupOverview } from "@crm/core/data-admin";
import type { BackupScheduleInput } from "@crm/core/data-admin/schedule";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";
import { backups } from "@/server/data-admin/backups";

type Failure = Extract<ActionState, { status: "error" }>;
export type BackupResult = Failure | { status: "success"; overview: BackupOverview };

/** The service itself asks for the administrator profile as well. */
async function run(
  ctx: OrgContext,
  allowed: Promise<void>,
  work?: () => Promise<{ action: AuditAction; id?: string } | null>,
): Promise<BackupResult> {
  try {
    await allowed;
    const done = await work?.();
    if (done)
      await noteSettings(ctx, {
        area: "data_backup",
        action: done.action,
        targetId: done.id ?? "schedule",
      });
    return { status: "success", overview: await backups.overview(ctx) };
  } catch (error) {
    return (await actionErrorState(error)) as Failure;
  }
}

export async function loadBackups(orgSlug: string): Promise<BackupResult> {
  const ctx = await requireOrgContext(orgSlug);
  return run(ctx, requireActionPermission(ctx, { admin: "dataManagement" }));
}

export async function startBackup(orgSlug: string): Promise<BackupResult> {
  const ctx = await requireOrgContext(orgSlug);
  return run(ctx, requireActionPermission(ctx, { admin: "dataManagement" }), async () => ({
    action: "created",
    id: await backups.start(ctx),
  }));
}

export async function scheduleBackup(
  orgSlug: string,
  input: BackupScheduleInput,
): Promise<BackupResult> {
  const ctx = await requireOrgContext(orgSlug);
  return run(ctx, requireActionPermission(ctx, { admin: "dataManagement" }), async () => {
    await backups.schedule(ctx, input);
    return { action: "activated" };
  });
}

export async function stopBackupSchedule(orgSlug: string): Promise<BackupResult> {
  const ctx = await requireOrgContext(orgSlug);
  return run(ctx, requireActionPermission(ctx, { admin: "dataManagement" }), async () =>
    (await backups.stop(ctx)) ? { action: "deactivated" } : null,
  );
}
