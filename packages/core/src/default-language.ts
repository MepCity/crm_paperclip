export type InterfaceLanguage = "en" | "tr";

/**
 * The interface language of everybody who has not picked one: people without a saved preference,
 * visitors before they sign in, and messages that cannot tell who reads them. Turkish unless
 * `CRM_DEFAULT_LANGUAGE=en`. The setting is read on the server only.
 */
export function defaultLanguage(
  value: string | undefined = process.env.CRM_DEFAULT_LANGUAGE,
): InterfaceLanguage {
  return value?.trim().toLowerCase() === "en" ? "en" : "tr";
}
