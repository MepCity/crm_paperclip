"use server";

import type { OrgContext } from "@crm/core";
import { loggedModule } from "@crm/core/access";
import type { AuditAction } from "@crm/core/audit-log";
import { isAutomationModule } from "@crm/core/automation/model";
import { isAppError, NotFoundError, type ValidationError } from "@crm/core/errors";
import {
  type CreateKioskInput,
  type Kiosk,
  type KioskPlace,
  type KioskPlaceInput,
  kioskModulesOf,
} from "@crm/core/kiosks";
import type { FieldDefinition } from "@crm/core/records";
import { requireActionPermission } from "@/lib/access/action-guard";
import { errorLocalizer } from "@/lib/api/error-language";
import { errorLanguage } from "@/lib/api/server";
import { getKioskSetup } from "@/lib/kiosks";
import { getRecordService } from "@/lib/records";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";
import { kioskPlaces, placeKioskButton, unplaceKiosk } from "@/server/custom-actions/kiosk-places";
import type { KioskResult, KioskVersion } from "./types";

async function managed<T>(
  orgSlug: string,
  work: (ctx: OrgContext) => Promise<T>,
): Promise<KioskResult<T>> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    return { ok: true, value: await work(ctx) };
  } catch (error) {
    const { message, fields, internal } = errorLocalizer(await errorLanguage(ctx.userId));
    if (!isAppError(error)) {
      console.error("Kiosk change failed", error);
      return { ok: false, message: internal };
    }
    if (error.code !== "validation") return { ok: false, message: message(error) };
    const { fieldErrors, fieldErrorTexts } = error as ValidationError;
    const sentences = fields(error as ValidationError);
    return {
      ok: false,
      message: message(error),
      // A plain message is a code the screen has a sentence for; a keyed one is the sentence.
      fields: Object.fromEntries(
        Object.entries(fieldErrors).map(([path, codes]) => [
          path,
          codes.map((code, index) =>
            fieldErrorTexts?.[path]?.[index] ? (sentences[path]?.[index] ?? code) : code,
          ),
        ]),
      ),
    };
  }
}

const placeOfLog = async (ctx: OrgContext, kiosk: Kiosk) => {
  const module = await loggedModule(ctx, [kiosk.module, ...kioskModulesOf(kiosk)]);
  return module ? { module } : {};
};

const note = async (ctx: OrgContext, action: AuditAction, kiosk: Kiosk) =>
  noteSettings(ctx, {
    area: "kiosks",
    action,
    targetId: kiosk.id,
    targetName: kiosk.name,
    ...(await placeOfLog(ctx, kiosk)),
  });

/** On a record page a kiosk is a custom button, which the log lists like any other. */
const noteButton = async (
  ctx: OrgContext,
  action: AuditAction,
  kiosk: Kiosk,
  targetId: string,
  name: string,
) =>
  noteSettings(ctx, {
    area: "custom_buttons",
    action,
    targetId,
    targetName: name.trim(),
    ...(await placeOfLog(ctx, kiosk)),
  });

/** The fields of a module the builder works with. */
export async function loadKioskFields(
  orgSlug: string,
  module: string,
): Promise<KioskResult<readonly FieldDefinition[]>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    if (!isAutomationModule(module)) throw new NotFoundError();
    return (await getRecordService(ctx).getModule(module)).fields;
  });
}

export async function createKiosk(
  orgSlug: string,
  input: CreateKioskInput,
): Promise<KioskResult<string>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const created = await getKioskSetup().create(ctx, input);
    await note(ctx, "created", created);
    return created.id;
  });
}

export async function saveKioskDraft(
  orgSlug: string,
  id: string,
  revision: number,
  input: KioskVersion,
): Promise<KioskResult<Kiosk>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const saved = await getKioskSetup().saveDraft(ctx, id, revision, input);
    await note(ctx, "updated", saved);
    return saved;
  });
}

export async function publishKiosk(
  orgSlug: string,
  id: string,
  revision: number,
  input: KioskVersion,
): Promise<KioskResult<Kiosk>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const saved = await getKioskSetup().publish(ctx, id, revision, input);
    await note(ctx, "published", saved);
    return saved;
  });
}

export async function discardKioskDraft(
  orgSlug: string,
  id: string,
  revision: number,
): Promise<KioskResult<Kiosk>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const saved = await getKioskSetup().discardDraft(ctx, id, revision);
    await note(ctx, "updated", saved);
    return saved;
  });
}

export async function setKioskEnabled(
  orgSlug: string,
  id: string,
  enabled: boolean,
): Promise<KioskResult> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    await note(
      ctx,
      enabled ? "activated" : "deactivated",
      await getKioskSetup().setEnabled(ctx, id, enabled),
    );
    return null;
  });
}

export async function copyKiosk(
  orgSlug: string,
  id: string,
  name: string,
): Promise<KioskResult<string>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const copy = await getKioskSetup().copy(ctx, id, name);
    await note(ctx, "created", copy);
    return copy.id;
  });
}

export async function deleteKiosk(orgSlug: string, id: string): Promise<KioskResult> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    await note(ctx, "deleted", await getKioskSetup().remove(ctx, id));
    return null;
  });
}

export async function placeKiosk(
  orgSlug: string,
  id: string,
  input: KioskPlaceInput,
): Promise<KioskResult<KioskPlace[]>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const kiosk = await getKioskSetup().get(ctx, id);
    const button = await placeKioskButton(ctx, kiosk, input);
    await note(ctx, "updated", kiosk);
    if (button)
      await noteButton(ctx, button.created ? "created" : "updated", kiosk, button.id, input.title);
    return kioskPlaces(ctx, kiosk);
  });
}

export async function removeKioskPlace(
  orgSlug: string,
  id: string,
  placeId: string,
): Promise<KioskResult<KioskPlace[]>> {
  return managed(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const kiosk = await getKioskSetup().get(ctx, id);
    const button = await unplaceKiosk(ctx, kiosk, placeId);
    await note(ctx, "updated", kiosk);
    if (button !== null) await noteButton(ctx, "deleted", kiosk, placeId, button);
    return kioskPlaces(ctx, kiosk);
  });
}
