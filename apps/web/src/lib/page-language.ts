import type { Metadata } from "next";
import { headers } from "next/headers";
import { type MessageKey, translator } from "@/i18n/catalogs";
import { getUiTranslations, requestLanguage } from "@/i18n/request";
import type { UiLanguage } from "@/i18n/resolve-language";
import { getSession } from "@/lib/session";
import { visitorLanguage } from "./public-language";

/**
 * Language of an app-level page that may be opened signed out (sign-in, sign-up, invitation,
 * 404): the saved preference of a signed-in user, otherwise the visitor's browser language.
 */
export async function pageLanguage(): Promise<UiLanguage> {
  if (await getSession()) return requestLanguage();
  return visitorLanguage((await headers()).get("accept-language"));
}

export async function pageTranslations() {
  return translator(await pageLanguage());
}

/** Route metadata whose title follows the signed-in user's interface language. */
export function titleMetadata(key: MessageKey) {
  return async (): Promise<Metadata> => ({ title: (await getUiTranslations())(key) });
}
