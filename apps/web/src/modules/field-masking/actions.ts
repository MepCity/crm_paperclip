"use server";

import { isAppError, type ValidationError } from "@crm/core/errors";
import { saveMaskingSettings } from "@crm/core/masking";
import type { MaskingInput, MaskingSettings } from "@crm/core/masking/model";
import { requireActionPermission } from "@/lib/access/action-guard";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

export type MaskingAnswer =
  | { ok: true; settings: MaskingSettings }
  /** `fields` has what is wrong by `Module.Field`. */
  | { ok: false; message: string | null; fields: Record<string, readonly MaskingProblem[]> };
/** A sentence, and what it names: the page knows the names people read. */
export interface MaskingProblem {
  text: string;
  key?: string;
  values?: Readonly<Record<string, string | number>>;
}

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
    if (state.status !== "error") return { ok: false, message: null, fields: {} };
    const known = (error as Partial<ValidationError>).fieldErrorTexts;
    return {
      ok: false,
      message: state.message,
      fields: Object.fromEntries(
        Object.entries(state.fieldErrors ?? {}).map(([place, lines]) => [
          place,
          lines.map((text, index) => {
            const { key, values } = known?.[place]?.[index] ?? {};
            return { text, ...(key ? { key } : {}), ...(values ? { values } : {}) };
          }),
        ]),
      ),
    };
  }
}
