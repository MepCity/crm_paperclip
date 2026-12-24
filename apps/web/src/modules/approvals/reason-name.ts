"use client";

import { isReadyReason, type NamedReason } from "@crm/core/approvals/reasons";
import { useUiTranslations } from "@/i18n/client-provider";

/** What a reason for a rejection is called; ready ones follow the language until they are renamed. */
export function useReasonName(): (reason: NamedReason) => string {
  const t = useUiTranslations();
  return ({ id, name }) => name ?? (isReadyReason(id) ? t(`approvals.detail.reason.${id}`) : id);
}
