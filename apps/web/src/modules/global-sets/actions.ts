"use server";

import type { OrgContext } from "@crm/core";
import type { AuditAction } from "@crm/core/audit-log";
import type {
  GlobalSetDetails,
  GlobalSetInput,
  ValueImpact,
} from "@crm/core/records/global-set-service";
import { revalidatePath } from "next/cache";
import { declareActionExempt, requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { getGlobalSetService } from "@/lib/customization";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

const ACCESS = { admin: "moduleCustomization" } as const;

/** What was read, or why it was not. */
export type Answer<T> = { data: T; error?: undefined } | { data?: undefined; error: string };

/** The message for the person; the errors of the fields are for callers of the API. */
async function messageOf(error: unknown): Promise<string> {
  const state = await actionErrorState(error);
  return state.status === "error" ? state.message : "";
}

async function read<T>(work: () => Promise<T>): Promise<Answer<T>> {
  try {
    return { data: await work() };
  } catch (error) {
    return { error: await messageOf(error) };
  }
}

async function change(
  ctx: OrgContext,
  action: AuditAction,
  targetName: string,
  work: () => Promise<string>,
): Promise<ActionState> {
  try {
    const targetId = await work();
    await noteSettings(ctx, { area: "global_sets", action, targetId, targetName });
  } catch (error) {
    return { status: "error", message: await messageOf(error) };
  }
  // The values appear on every page with a field on the set.
  revalidatePath(`/crm/${ctx.orgSlug}`, "layout");
  return { status: "success" };
}

export async function loadGlobalSet(
  orgSlug: string,
  id: string,
): Promise<Answer<GlobalSetDetails>> {
  const ctx = await requireOrgContext(orgSlug);
  return read(async () => {
    await requireActionPermission(ctx, ACCESS);
    return getGlobalSetService(ctx).read(id);
  });
}

/** What records and definitions ask for before these values can be taken away. */
export async function loadValueImpact(
  orgSlug: string,
  id: string,
  values: readonly string[],
): Promise<Answer<ValueImpact[]>> {
  const ctx = await requireOrgContext(orgSlug);
  return read(async () => {
    await requireActionPermission(ctx, ACCESS);
    return getGlobalSetService(ctx).impact(id, values);
  });
}

/** The same for a field that is about to take its values from the set. */
export async function loadJoinImpact(
  orgSlug: string,
  module: string,
  fieldId: string,
  id: string,
): Promise<Answer<ValueImpact[]>> {
  declareActionExempt(
    "the service asks who sets up the module, in a team module its administrators",
  );
  const ctx = await requireOrgContext(orgSlug);
  return read(() => getGlobalSetService(ctx).joinImpact(module, fieldId, id));
}

export async function saveGlobalSet(
  orgSlug: string,
  input: GlobalSetInput,
  existing?: { id: string; revision: number },
): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, existing ? "updated" : "created", input.name, async () => {
    await requireActionPermission(ctx, ACCESS);
    const service = getGlobalSetService(ctx);
    if (!existing) return service.create(input);
    await service.save(existing.id, existing.revision, input);
    return existing.id;
  });
}

export async function deleteGlobalSet(
  orgSlug: string,
  id: string,
  name: string,
): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, "deleted", name, async () => {
    await requireActionPermission(ctx, ACCESS);
    await getGlobalSetService(ctx).remove(id);
    return id;
  });
}

/** Makes the values of a field a set, which the field then uses. */
export async function createSetFromField(
  orgSlug: string,
  module: string,
  fieldId: string,
  revision: string,
  name: string,
): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  return change(ctx, "created", name, async () => {
    await requireActionPermission(ctx, ACCESS);
    return getGlobalSetService(ctx).createFromField(module, fieldId, revision, { name });
  });
}
