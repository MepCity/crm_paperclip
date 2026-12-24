"use client";

import { textLocale, zonedDay } from "@crm/core/format";
import type { FieldValue } from "@crm/core/records";
import { EMPTY_FIELD_DISPLAY } from "@/components/records/field-format";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";

const DAY = 86_400_000;
const LOOKS = {
  future: "bg-success/10 text-success",
  today: "bg-warning/10 text-warning",
  late: "bg-danger/10 text-danger",
  done: "bg-surface-hover text-text-muted",
} as const;

/** The day a task is due, by its month and day: how near it is shows in the color and in words. */
export function DueBadge({ day, done }: { day: FieldValue; done: boolean }) {
  const t = useUiTranslations();
  const format = useFormat();
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return EMPTY_FIELD_DISPLAY;
  const at = Date.parse(day);
  const days = Math.round((Date.parse(zonedDay(new Date(), format.timeZone)) - at) / DAY);
  const look = done ? "done" : days > 0 ? "late" : days === 0 ? "today" : "future";
  const locale = textLocale(format);
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(at);
  const text = `${part({ month: "short" })} ${part({ day: "numeric" })}`;
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span
        title={part({ dateStyle: "long" })}
        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-semibold ${LOOKS[look]}`}
      >
        <Icons.flag aria-hidden className="size-3" />
        {look === "today" ? t("homePages.due.today") : text.toLocaleUpperCase(locale)}
      </span>
      {look === "late" && (
        <span className="text-xs text-danger">{t("homePages.due.late", { count: days })}</span>
      )}
    </span>
  );
}
