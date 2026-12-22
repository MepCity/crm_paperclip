import type { MessageKey, MessageValues } from "@/i18n/catalogs";

export function relativeUpdate(
  updatedAt: string,
  now: number,
  t: (key: MessageKey, values?: MessageValues) => string,
) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(updatedAt)) / 60000));
  if (minutes < 1) return t("modules.reports.updatedJustNow");
  if (minutes < 60) return t("modules.reports.updatedMinAgo", { count: minutes });
  return t("modules.reports.updatedHourAgo", { count: Math.floor(minutes / 60) });
}
