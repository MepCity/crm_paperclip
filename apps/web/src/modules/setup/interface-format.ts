import type { FormatOptions } from "@crm/core/format";

/**
 * Month and weekday names follow the interface language, not the organization locale: an
 * English interface never shows Turkish month names and vice versa. The organization locale is
 * kept when it already speaks the interface language (for example en-GB day order).
 */
export function interfaceFormat(format: FormatOptions): FormatOptions {
  const language = format.language === "tr" ? "tr" : "en";
  if (format.locale.toLowerCase().split("-")[0] === language) return format;
  return { ...format, locale: language === "tr" ? "tr-TR" : "en-US" };
}
