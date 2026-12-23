"use server";

import type { AuditAction } from "@crm/core/audit-log";
import type {
  GlobalSetDetails,
  GlobalSetInput,
  GlobalSetService,
  ValueImpact,
} from "@crm/core/records/global-set-service";
import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/access/action-guard";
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

async function read<T>(
  orgSlug: string,
  work: (service: GlobalSetService) => Promise<T>,
): Promise<Answer<T>> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, ACCESS);
    return { data: await work(getGlobalSetService(ctx)) };
  } catch (error) {
    return { error: await messageOf(error) };
  }
}

async function change(
  orgSlug: string,
  action: AuditAction,
  targetName: string,
  work: (service: GlobalSetService) => Promise<string>,
): Promise<ActionState> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, ACCESS);
    const targetId = await work(getGlobalSetService(ctx));
    await noteSettings(ctx, { area: "global_sets", action, targetId, targetName });
  } catch (error) {
    return { status: "error", message: await messageOf(error) };
  }
  // The values appear on every page with a field on the set.
  revalidatePath(`/crm/${orgSlug}`, "layout");
  return { status: "success" };
}

export const loadGlobalSet = async (
  orgSlug: string,
  id: string,
): Promise<Answer<GlobalSetDetails>> => read(orgSlug, (service) => service.read(id));

/** What records and definitions ask for before these values can be taken away. */
export const loadValueImpact = async (
  orgSlug: string,
  id: string,
  values: readonly string[],
): Promise<Answer<ValueImpact[]>> => read(orgSlug, (service) => service.impact(id, values));

/** The same for a field that is about to take its values from the set. */
export const loadJoinImpact = async (
  orgSlug: string,
  module: string,
  fieldId: string,
  id: string,
): Promise<Answer<ValueImpact[]>> =>
  read(orgSlug, (service) => service.joinImpact(module, fieldId, id));

export async function saveGlobalSet(
  orgSlug: string,
  input: GlobalSetInput,
  existing?: { id: string; revision: number },
): Promise<ActionState> {
  return change(orgSlug, existing ? "updated" : "created", input.name, async (service) => {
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
  return change(orgSlug, "deleted", name, async (service) => {
    await service.remove(id);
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
  return change(orgSlug, "created", name, (service) =>
    service.createFromField(module, fieldId, revision, { name }),
  );
}
