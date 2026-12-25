"use client";

import { useUiTranslations } from "@/i18n/client-provider";

export function ReminderMailHint({ task = false }: { task?: boolean }) {
  const t = useUiTranslations();
  return (
    <p className="text-sm text-text-muted">
      {t(task ? "records.reminder.taskMailHint" : "records.reminder.mailHint")}
    </p>
  );
}
