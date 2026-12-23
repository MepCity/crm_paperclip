"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import { clientCodeEnabled, setClientCodeEnabled as storeEnabled } from "@crm/core/client-code";
import type { ClientScript, CodeVersion, ScriptInput } from "@crm/core/client-code/model";
import type { FieldDefinition } from "@crm/core/records";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getClientScripts } from "@/lib/client-code";
import { getRecordService } from "@/lib/records";
import { answered, type Result } from "@/modules/functions/result";
import { noteSettings } from "@/server/audit-log/record";

// The services ask for an administrator on every call; the profile key alone is not enough.
/** The code stays out of the audit log; the versions have it. */
const note = (ctx: OrgContext, action: AuditAction, script: ClientScript) =>
  noteSettings(ctx, {
    area: "client_scripts",
    action,
    targetId: script.id,
    targetName: script.name,
    module: script.module,
  });

/** One switch for all scripts and widgets of the organization. */
export async function setClientCodeEnabled(
  orgSlug: string,
  enabled: boolean,
): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    if ((await clientCodeEnabled(ctx)) === enabled) return null;
    await storeEnabled(ctx, enabled);
    await noteSettings(ctx, {
      area: "client_scripts",
      action: enabled ? "activated" : "deactivated",
    });
    return null;
  });
}

export async function loadScriptFields(
  orgSlug: string,
  module: string,
): Promise<Result<readonly FieldDefinition[]>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    return (await getRecordService(ctx).getModule(module)).fields;
  });
}

export async function saveScript(
  orgSlug: string,
  input: ScriptInput,
  existing?: { id: string; revision: number },
): Promise<Result<ClientScript>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const saved = existing
      ? await getClientScripts().save(ctx, existing.id, input, existing.revision)
      : await getClientScripts().create(ctx, input);
    if (saved.revision !== existing?.revision)
      await note(ctx, existing ? "updated" : "created", saved);
    return saved;
  });
}

export async function setScriptActive(
  orgSlug: string,
  id: string,
  active: boolean,
): Promise<Result<ClientScript>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const saved = await getClientScripts().setActive(ctx, id, active);
    await note(ctx, active ? "activated" : "deactivated", saved);
    return saved;
  });
}

export async function deleteScript(orgSlug: string, id: string): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    await note(ctx, "deleted", await getClientScripts().remove(ctx, id));
    return null;
  });
}

export async function loadScriptVersions(
  orgSlug: string,
  id: string,
): Promise<Result<CodeVersion[]>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    return getClientScripts().versions(ctx, id);
  });
}

export async function loadScriptVersion(
  orgSlug: string,
  id: string,
  version: number,
): Promise<Result<ScriptInput>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    return getClientScripts().version(ctx, id, version);
  });
}

export async function restoreScript(
  orgSlug: string,
  id: string,
  version: number,
  revision: number,
): Promise<Result<ClientScript>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const saved = await getClientScripts().restore(ctx, id, version, revision);
    if (saved.revision !== revision) await note(ctx, "restored", saved);
    return saved;
  });
}
