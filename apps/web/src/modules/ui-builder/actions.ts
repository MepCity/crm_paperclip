"use server";

import type { OrgContext } from "@crm/core";
import { assertSetupOpen } from "@crm/core/access";
import type { AuditAction } from "@crm/core/audit-log";
import { isAppError } from "@crm/core/errors";
import type {
  ComponentDefinition,
  ComponentPlace,
  ComponentPlaceInput,
  ComponentVersion,
  CreateComponentInput,
  DraftInput,
  UiComponent,
} from "@crm/core/ui-components";
import { requireActionPermission } from "@/lib/access/action-guard";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";
import { getUiComponents } from "@/lib/ui-components";
import type { Result } from "@/modules/functions/result";
import { noteSettings } from "@/server/audit-log/record";
import { addressFieldsOf } from "@/server/custom-actions/service";

const RIGHT = { admin: "moduleCustomization" } as const;
/**
 * Runs one action and turns a refusal into its answer. The service lets administrators alone do
 * any of this and asks for that itself.
 */
async function managed<T>(
  orgSlug: string,
  work: (ctx: OrgContext) => Promise<T>,
): Promise<Result<T>> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    return { ok: true, value: await work(ctx) };
  } catch (error) {
    if (!isAppError(error)) {
      console.error("A change of an interface component failed", error);
      return { ok: false, message: null, fields: {} };
    }
    const state = await actionErrorState(error);
    return state.status === "error"
      ? { ok: false, message: state.message, fields: state.fieldErrors ?? {} }
      : { ok: false, message: null, fields: {} };
  }
}
const note = (ctx: OrgContext, action: AuditAction, { id, name }: { id: string; name: string }) =>
  noteSettings(ctx, { area: "ui_components", action, targetId: id, targetName: name });

export async function createComponent(
  orgSlug: string,
  input: CreateComponentInput,
): Promise<Result<string>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, RIGHT);
    const made = await getUiComponents().create(ctx, input, null);
    await note(ctx, "created", made);
    return made.id;
  });
}

export async function saveComponentDraft(
  orgSlug: string,
  id: string,
  revision: number,
  input: DraftInput,
): Promise<Result<UiComponent>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, RIGHT);
    const saved = await getUiComponents().saveDraft(ctx, id, revision, input);
    await note(ctx, "updated", saved);
    return saved;
  });
}

export async function publishComponent(
  orgSlug: string,
  id: string,
  revision: number,
  input: DraftInput,
  text: string,
): Promise<Result<UiComponent>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, RIGHT);
    const saved = await getUiComponents().publish(ctx, id, revision, input, text);
    await note(ctx, "published", saved);
    return saved;
  });
}

export async function deleteComponent(orgSlug: string, id: string): Promise<Result<null>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, RIGHT);
    await note(ctx, "deleted", await getUiComponents().remove(ctx, id));
    return null;
  });
}

export async function loadComponentVersions(
  orgSlug: string,
  id: string,
): Promise<Result<ComponentVersion[]>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, RIGHT);
    return getUiComponents().versions(ctx, id);
  });
}

export async function loadComponentVersion(
  orgSlug: string,
  id: string,
  version: number,
): Promise<Result<ComponentDefinition>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, RIGHT);
    return getUiComponents().version(ctx, id, version);
  });
}

export async function placeComponent(
  orgSlug: string,
  id: string,
  input: ComponentPlaceInput,
): Promise<Result<ComponentPlace[]>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, RIGHT);
    await note(ctx, "updated", await getUiComponents().place(ctx, id, input));
    return getUiComponents().places(ctx, id);
  });
}

export async function removeComponentPlace(
  orgSlug: string,
  id: string,
  placeId: string,
): Promise<Result<ComponentPlace[]>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, RIGHT);
    await note(ctx, "updated", await getUiComponents().removePlace(ctx, id, placeId));
    return getUiComponents().places(ctx, id);
  });
}

export interface PlaceField {
  apiName: string;
  label: string;
  /** A field of the organization keeps the label it was given. */
  custom: boolean;
}
/** Fields of a module that can fill a variable. */
export async function loadPlaceFields(
  orgSlug: string,
  module: string,
): Promise<Result<PlaceField[]>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, RIGHT);
    await assertSetupOpen(ctx, [module]);
    return (await addressFieldsOf(ctx.orgId, module)).map(({ id, apiName, label }) => ({
      ...{ apiName, label, custom: !id.startsWith("field:") },
    }));
  });
}
