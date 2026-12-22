"use client";

import { useUiTranslations } from "@/i18n/client-provider";

export function RelatedRecordsListError() {
  const t = useUiTranslations();
  return (
    <div data-part="error" className="py-8 text-center text-md text-text-empty">
      {t("recordUi.detail.loadRecordsFailed")}
    </div>
  );
}
