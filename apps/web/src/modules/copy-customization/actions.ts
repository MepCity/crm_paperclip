"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import {
  cancelTransfer,
  createTransferKey,
  receiveConfiguration,
  receiverOfKey,
  sendConfiguration,
  type TransferResult,
} from "@crm/core/copy-customization";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { moduleNameGuard } from "@/lib/made-modules";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

type Failure = Extract<ActionState, { status: "error" }>;
export type Answer<T> = Failure | ({ status: "success" } & T);

/** The service asks for the administrator profile itself; the key is never noted anywhere. */
async function run<T>(
  ctx: OrgContext,
  allowed: Promise<void>,
  work: () => Promise<T>,
  note?: (done: T) => { action: AuditAction; name: string | null },
): Promise<Answer<T>> {
  try {
    await allowed;
    const done = await work();
    if (note) {
      const { action, name } = note(done);
      await noteSettings(ctx, {
        area: "copy_customization",
        action,
        targetId: "transfer",
        targetName: name,
      });
    }
    return { status: "success", ...done };
  } catch (error) {
    return (await actionErrorState(error)) as Failure;
  }
}

export async function makeKey(orgSlug: string): Promise<Answer<{ key: string }>> {
  const ctx = await requireOrgContext(orgSlug);
  return run(
    ctx,
    requireActionPermission(ctx, { admin: "moduleCustomization" }),
    () => createTransferKey(ctx),
    () => ({ action: "created", name: null }),
  );
}

export async function cancelCopy(orgSlug: string): Promise<Answer<object>> {
  const ctx = await requireOrgContext(orgSlug);
  return run(
    ctx,
    requireActionPermission(ctx, { admin: "moduleCustomization" }),
    async () => {
      await cancelTransfer(ctx);
      return {};
    },
    () => ({ action: "deleted", name: null }),
  );
}

export async function checkKey(orgSlug: string, key: string): Promise<Answer<{ name: string }>> {
  const ctx = await requireOrgContext(orgSlug);
  return run(ctx, requireActionPermission(ctx, { admin: "moduleCustomization" }), () =>
    receiverOfKey(ctx, key),
  );
}

export async function sendCopy(orgSlug: string, key: string): Promise<Answer<{ name: string }>> {
  const ctx = await requireOrgContext(orgSlug);
  return run(
    ctx,
    requireActionPermission(ctx, { admin: "moduleCustomization" }),
    () => sendConfiguration(ctx, key),
    ({ name }) => ({ action: "published", name }),
  );
}

export async function receiveCopy(
  orgSlug: string,
  sentAt: string,
): Promise<Answer<TransferResult & { source: string }>> {
  const ctx = await requireOrgContext(orgSlug);
  return run(
    ctx,
    requireActionPermission(ctx, { admin: "moduleCustomization" }),
    () => receiveConfiguration(ctx, sentAt, { assertModuleNames: moduleNameGuard(ctx.orgId) }),
    ({ source }) => ({ action: "updated", name: source }),
  );
}
