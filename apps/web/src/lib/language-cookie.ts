import { cookies } from "next/headers";
import { supportedLanguage, type UiLanguage } from "@/i18n/resolve-language";

export const LANGUAGE_COOKIE = "crm_language";
export const LANGUAGE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;

/**
 * The language this visitor picked on a signed-out page; nothing when they never picked one.
 * Reads `cookies()`, not the request header: only it already holds a choice made in this request.
 */
export async function chosenLanguage(): Promise<UiLanguage | undefined> {
  return supportedLanguage((await cookies()).get(LANGUAGE_COOKIE)?.value);
}
