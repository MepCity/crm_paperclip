"use client";

import { LanguageButtons } from "@/components/ui/language-buttons";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { chooseLanguageAction } from "./language-action";

/** Each language is written in itself, so its speakers find it whatever the page is in. */
export function LanguageChoice() {
  const t = useUiTranslations();
  return (
    <LanguageButtons
      label={t("app.auth.language")}
      selected={useUiLanguage()}
      action={chooseLanguageAction}
      className="auth-language"
    />
  );
}
