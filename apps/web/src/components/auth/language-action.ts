"use server";

import { parseEnv } from "@crm/core";
import { cookies } from "next/headers";
import { supportedLanguage } from "@/i18n/resolve-language";
import { declareActionExempt } from "@/lib/access/action-guard";
import { LANGUAGE_COOKIE, LANGUAGE_COOKIE_MAX_AGE } from "@/lib/language-cookie";

/** Remembers the language a visitor picked on a signed-out page, on this browser only. */
export async function chooseLanguageAction(formData: FormData): Promise<void> {
  declareActionExempt("public", "Stores a language preference cookie before anyone signed in.");
  const language = supportedLanguage(formData.get("language"));
  if (!language) return;
  (await cookies()).set(LANGUAGE_COOKIE, language, {
    path: "/",
    maxAge: LANGUAGE_COOKIE_MAX_AGE,
    sameSite: "lax",
    httpOnly: true,
    secure: new URL(parseEnv(process.env).APP_URL).protocol === "https:",
  });
}
