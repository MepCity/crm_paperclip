import { defaultLanguage } from "@crm/core/default-language";
import { english, turkish } from "@/i18n/catalogs";
import type { UiLanguage } from "@/i18n/resolve-language";

/**
 * Language of a visitor without a signed-in user (public web forms, customer portal).
 * The best-ranked supported tag of Accept-Language wins. A header without any supported tag (or no
 * header) follows the default language.
 */
export function visitorLanguage(acceptLanguage: string | null | undefined): UiLanguage {
  if (!acceptLanguage) return defaultLanguage();
  const ranked = acceptLanguage
    .split(",")
    .map((part, index) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = params
        .map((p) => p.trim())
        .find((p) => p.startsWith("q="))
        ?.slice(2);
      const quality = q === undefined ? 1 : Number(q);
      return {
        primary: tag.trim().toLowerCase().split("-")[0] ?? "",
        quality: Number.isFinite(quality) ? quality : 0,
        index,
      };
    })
    .filter((entry) => entry.primary && entry.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index);
  for (const entry of ranked) {
    if (entry.primary === "tr") return "tr";
    if (entry.primary === "en" || entry.primary === "*") return "en";
  }
  return defaultLanguage();
}

const enFields = english.metadata.fields as Record<string, string>;
const trFields = turkish.metadata.fields as Record<string, string>;

/**
 * Label of a public form field in the visitor's language. A label that is still the stock one
 * (the metadata label in English or in Turkish, or the API name) follows the visitor; a label the
 * admin typed stays exactly as typed.
 */
export function publicFieldLabel(
  language: UiLanguage,
  field: { fieldApiName: string; label?: string | null },
  stockLabel?: string,
): string {
  const apiName = field.fieldApiName;
  const label = field.label?.trim() ? field.label : (stockLabel ?? apiName);
  const keyByLabel = stockLabel
    ? Object.entries(enFields).find(([, value]) => value === stockLabel)?.[0]
    : undefined;
  const key = enFields[apiName] !== undefined ? apiName : keyByLabel;
  const defaults = new Set(
    [apiName, stockLabel, key && enFields[key], key && trFields[key]].filter(
      (value): value is string => Boolean(value),
    ),
  );
  if (!defaults.has(label)) return label;
  if (language === "tr") return (key && trFields[key]) || stockLabel || label;
  return stockLabel || (key && enFields[key]) || label;
}

/** A setting still holding its default text in either language is shown in the visitor's. */
export function isDefaultText(value: string | null | undefined, defaults: readonly string[]) {
  return !value?.trim() || defaults.includes(value.trim());
}
