"use client";

import { useUiTranslations } from "@/i18n/client-provider";

export function ReminderMailHint() {
  const t = useUiTranslations();
  return <p className="text-sm text-text-muted">{t("records.reminder.mailHint")}</p>;
}
