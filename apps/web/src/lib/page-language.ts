import { defaultLanguage } from "@crm/core/default-language";
import type { Metadata } from "next";
import { english, type MessageKey, translator } from "@/i18n/catalogs";
import { requestLanguage } from "@/i18n/request";
import type { UiLanguage } from "@/i18n/resolve-language";
import { getSession } from "@/lib/session";
import { chosenLanguage } from "./language-cookie";

/**
 * Language of an app-level page that may be opened signed out (sign-in, sign-up, invitation,
 * 404): the saved preference of a signed-in user, otherwise the language the visitor picked on a
 * signed-out page, otherwise the default language of this server (never the browser language).
 */
export async function pageLanguage(): Promise<UiLanguage> {
  if (await getSession()) return requestLanguage();
  return (await chosenLanguage()) ?? defaultLanguage();
}

export async function pageTranslations() {
  return translator(await pageLanguage());
}

/**
 * Route metadata whose title follows the interface language: the signed-in user's saved
 * language, otherwise that of the signed-out page. The one way a page
 * sets its browser tab title.
 */
export function titleMetadata(key: MessageKey, fallback?: string) {
  return async (): Promise<Metadata> => ({
    title:
      fallback !== undefined && !hasEnglishMessage(key)
        ? fallback
        : (await pageTranslations())(key),
  });
}

/** Whether `key` names a message (a computed key, such as a module's plural, may not). */
function hasEnglishMessage(key: string): boolean {
  let node: unknown = english;
  for (const part of key.split(".")) {
    if (!node || typeof node !== "object" || !(part in node)) return false;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string";
}
