import type { Repeat } from "@crm/core/functions/recurrence";
import type { useUiTranslations } from "@/i18n/client-provider";

export const FREQUENCIES = [
  "once",
  "hourly",
  "daily",
  "weekly",
  "monthly",
  "yearly",
  "custom",
] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export const frequencyOf = ({ kind }: Repeat): Frequency =>
  FREQUENCIES.find((known) => known === kind) ?? "custom";

/** "Every 2 hours", or the name of a plain frequency. */
export function frequencyText(t: ReturnType<typeof useUiTranslations>, repeat: Repeat): string {
  switch (repeat.kind) {
    case "hourly":
    case "custom_day":
    case "custom_week":
    case "custom_month":
    case "custom_year":
      return t(`functions.schedule.summary.${repeat.kind}`, { count: repeat.every });
    default:
      return t(`functions.schedule.kinds.${repeat.kind}`);
  }
}
