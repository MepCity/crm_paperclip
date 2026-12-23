import { headers } from "next/headers";
import { supportedLanguage, type UiLanguage } from "@/i18n/resolve-language";

export const LANGUAGE_COOKIE = "crm_language";
export const LANGUAGE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;

/** The language this visitor picked on a signed-out page; nothing when they never picked one. */
export async function chosenLanguage(): Promise<UiLanguage | undefined> {
  const sent = (await headers()).get("cookie")?.split(";") ?? [];
  const choice = sent
    .map((pair) => pair.trim().split("="))
    .find(([name]) => name === LANGUAGE_COOKIE);
  return supportedLanguage(choice?.[1]);
}
