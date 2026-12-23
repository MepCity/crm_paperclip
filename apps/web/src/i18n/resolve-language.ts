import { defaultLanguage, type InterfaceLanguage } from "@crm/core/default-language";

export type UiLanguage = InterfaceLanguage;

export function supportedLanguage(value: unknown): UiLanguage | undefined {
  return value === "en" || value === "tr" ? value : undefined;
}

/** The saved preference, otherwise the default language of this server. */
export function resolveLanguage(savedPreference: unknown): UiLanguage {
  return supportedLanguage(savedPreference) ?? defaultLanguage();
}
