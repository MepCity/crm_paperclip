"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import {
  createVariable,
  createVariableGroup,
  deleteVariable,
  deleteVariableGroup,
  setVariableValues,
  updateVariable,
  updateVariableGroup,
  variableUses,
} from "@crm/core/variables";
import type {
  NamedBy,
  Variable,
  VariableChange,
  VariableGroupInput,
  VariableInput,
} from "@crm/core/variables/model";
import { requireActionPermission } from "@/lib/access/action-guard";
import { answered, type Result } from "@/modules/functions/result";
import { noteSettings } from "@/server/audit-log/record";

/** Only the names: a value may be a key to another service. */
const note = (
  ctx: OrgContext,
  action: AuditAction,
  items: readonly { id: string; name: string }[],
) =>
  noteSettings(
    ctx,
    ...items.map(({ id, name }) => ({
      area: "variables" as const,
      action,
      targetId: id,
      targetName: name,
    })),
  );

// The service asks for an administrator on every call; the profile key alone is not enough.

export async function addVariable(
  orgSlug: string,
  input: VariableInput,
): Promise<Result<Variable>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const saved = await createVariable(ctx, input);
    await note(ctx, "created", [saved]);
    return saved;
  });
}

export async function changeVariable(
  orgSlug: string,
  id: string,
  input: VariableChange,
  revision: number,
): Promise<Result<Variable>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const saved = await updateVariable(ctx, id, input, revision);
    await note(ctx, "updated", [saved]);
    return saved;
  });
}

export async function changeValues(
  orgSlug: string,
  changes: { key: string; value: string | null; revision: number }[],
): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    await note(ctx, "updated", await setVariableValues(ctx, changes));
    return null;
  });
}

export async function removeVariable(orgSlug: string, id: string): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    await note(ctx, "deleted", [await deleteVariable(ctx, id)]);
    return null;
  });
}

export async function loadVariableUses(orgSlug: string, id: string): Promise<Result<NamedBy[]>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return variableUses(ctx, id);
  });
}

export async function saveGroup(
  orgSlug: string,
  input: VariableGroupInput,
  existing?: { id: string; revision: number },
): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const saved = existing
      ? await updateVariableGroup(ctx, existing.id, input, existing.revision)
      : await createVariableGroup(ctx, input);
    await note(ctx, existing ? "updated" : "created", [saved]);
    return null;
  });
}

export async function removeGroup(orgSlug: string, id: string): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    await note(ctx, "deleted", [await deleteVariableGroup(ctx, id)]);
    return null;
  });
}
