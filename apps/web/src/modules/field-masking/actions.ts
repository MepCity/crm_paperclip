"use server";

import { isAppError } from "@crm/core/errors";
import { saveMaskingSettings } from "@crm/core/masking";
import type { MaskingInput, MaskingSettings } from "@crm/core/masking/model";
import { requireActionPermission } from "@/lib/access/action-guard";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

export type MaskingAnswer =
  | { ok: true; settings: MaskingSettings }
  /** `fields` has a sentence by `Module.Field`. */
  | { ok: false; message: string | null; fields: Record<string, readonly string[]> };

export async function saveFieldMasking(
  orgSlug: string,
  input: MaskingInput,
  revision: number,
): Promise<MaskingAnswer> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { admin: "moduleCustomization" });
    const { settings, before } = await saveMaskingSettings(ctx, input, revision);
    await noteSettings(ctx, {
      area: "field_masking",
      action:
        settings.enabled === before.enabled
          ? "updated"
          : settings.enabled
            ? "activated"
            : "deactivated",
    });
    return { ok: true, settings };
  } catch (error) {
    if (!isAppError(error)) {
      console.error("The field masks could not be stored", error);
      return { ok: false, message: null, fields: {} };
    }
    const state = await actionErrorState(error);
    return state.status === "error"
      ? { ok: false, message: state.message, fields: state.fieldErrors ?? {} }
      : { ok: false, message: null, fields: {} };
  }
}
