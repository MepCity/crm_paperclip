"use client";

import { isAppError, type ValidationError } from "@crm/core/errors";
import { useUiTranslations } from "@/i18n/client-provider";

/** The server's reason in the reader's language, or a plain "could not be saved". */
export function useSplitFailureText(): (failure: unknown) => string {
  const t = useUiTranslations();
  return (failure) => {
    if (!isAppError(failure)) return t("records.split.saveFailed");
    const reasons = Object.values((failure as ValidationError).fieldErrors ?? {}).flat();
    return reasons.join(" ") || failure.message || t("records.split.saveFailed");
  };
}
