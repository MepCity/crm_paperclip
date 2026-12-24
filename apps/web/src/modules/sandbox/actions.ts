"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import {
  changeSandbox as changeStored,
  createSandbox as createStored,
  type DeploymentInput,
  deleteSandbox as deleteStored,
  deployChanges as deployStored,
  dropOrganizationFiles,
  rebuildSandbox as rebuildStored,
  setSandboxActive as setActive,
} from "@crm/core/sandbox";
import type { SandboxChange, SandboxInput } from "@crm/core/sandbox/model";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { moduleNameGuard } from "@/lib/made-modules";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

type Failure = Extract<ActionState, { status: "error" }>;
export type SandboxResult = Failure | { status: "success"; count?: number };

interface Done {
  action: AuditAction;
  id: string;
  name: string;
}

/** The service itself asks for the right as well. */
async function run(
  ctx: OrgContext,
  allowed: Promise<void>,
  work: () => Promise<Done>,
): Promise<SandboxResult> {
  try {
    await allowed;
    const { action, id, name } = await work();
    await noteSettings(ctx, { area: "sandbox", action, targetId: id, targetName: name });
    return { status: "success" };
  } catch (error) {
    return (await actionErrorState(error)) as Failure;
  }
}

export async function createSandbox(orgSlug: string, input: SandboxInput): Promise<SandboxResult> {
  const ctx = await requireOrgContext(orgSlug);
  return run(ctx, requireActionPermission(ctx, { admin: "manageSandbox" }), async () => {
    const { id, name } = await createStored(ctx, input);
    return { action: "created", id, name };
  });
}

export async function changeSandbox(
  orgSlug: string,
  id: string,
  revision: number,
  input: SandboxChange,
): Promise<SandboxResult> {
  const ctx = await requireOrgContext(orgSlug);
  return run(ctx, requireActionPermission(ctx, { admin: "manageSandbox" }), async () => {
    const { name } = await changeStored(ctx, id, revision, input);
    return { action: "updated", id, name };
  });
}

export async function setSandboxActive(
  orgSlug: string,
  id: string,
  active: boolean,
): Promise<SandboxResult> {
  const ctx = await requireOrgContext(orgSlug);
  return run(ctx, requireActionPermission(ctx, { admin: "manageSandbox" }), async () => {
    const { name } = await setActive(ctx, id, active);
    return { action: active ? "activated" : "deactivated", id, name };
  });
}

export async function rebuildSandbox(orgSlug: string, id: string): Promise<SandboxResult> {
  const ctx = await requireOrgContext(orgSlug);
  return run(ctx, requireActionPermission(ctx, { admin: "manageSandbox" }), async () => {
    const { name } = await rebuildStored(ctx, id, dropOrganizationFiles);
    return { action: "restored", id, name };
  });
}

export async function deleteSandbox(orgSlug: string, id: string): Promise<SandboxResult> {
  const ctx = await requireOrgContext(orgSlug);
  return run(ctx, requireActionPermission(ctx, { admin: "manageSandbox" }), async () => {
    const { name } = await deleteStored(ctx, id, dropOrganizationFiles);
    return { action: "deleted", id, name };
  });
}

/** The deployment writes its own audit entries, together with what it changes. */
export async function deployChanges(
  orgSlug: string,
  id: string,
  input: DeploymentInput,
): Promise<SandboxResult> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { admin: "manageSandbox" });
    const { items } = await deployStored(ctx, id, input, {
      assertModuleNames: moduleNameGuard(ctx.orgId),
    });
    return { status: "success", count: items.length };
  } catch (error) {
    return (await actionErrorState(error)) as Failure;
  }
}
