"use client";

import { useUiTranslations } from "@/i18n/client-provider";

/** Says what really happens to a reminder by email: no mail account can send one. */
export function ReminderMailHint() {
  const t = useUiTranslations();
  return <p className="text-sm text-text-muted">{t("records.reminder.mailHint")}</p>;
}
