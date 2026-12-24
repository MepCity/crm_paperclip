"use server";

import { type RejectReasonInput, saveRejectReasons } from "@crm/core/approvals";
import { isReadyReason } from "@crm/core/approvals/reasons";
import { isAppError, type ValidationError } from "@crm/core/errors";
import { revalidatePath } from "next/cache";
import { getUiTranslations } from "@/i18n/request";
import { requireActionPermission } from "@/lib/access/action-guard";
import { errorLocalizer } from "@/lib/api/error-language";
import { errorLanguage } from "@/lib/api/server";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";

/** Stores the reasons for a rejection; the answer is what went wrong, or null. */
export async function storeRejectReasons(
  orgSlug: string,
  input: RejectReasonInput,
): Promise<string | null> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const { changes } = await saveRejectReasons(ctx, input);
    const t = await getUiTranslations();
    await noteSettings(
      ctx,
      ...changes.map(({ id, name, action }) => ({
        ...({ area: "review_processes", action, targetId: id } as const),
        targetName: name ?? (isReadyReason(id) ? t(`approvals.detail.reason.${id}`) : id),
      })),
    );
    if (changes.length) revalidatePath(`/crm/${orgSlug}/settings/review-processes/reasons`);
    return null;
  } catch (error) {
    const { message, fields, internal } = errorLocalizer(await errorLanguage(ctx.userId));
    if (!isAppError(error)) {
      console.error("Saving the reasons for a rejection failed", error);
      return internal;
    }
    if (error.code !== "validation") return message(error);
    return Object.values(fields(error as ValidationError))
      .flat()
      .join(" ");
  }
}
