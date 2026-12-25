import type { ReactNode } from "react";
import { LanguageProvider } from "./client-provider";
import { LanguageTexts } from "./language-texts";
import type { UiLanguage } from "./resolve-language";

/**
 * The interface language of everything below, with the texts of that language only (ADR 0014).
 * After a change of language the page keeps what it shows until the other texts are there.
 */
export function PageLanguage({
  language,
  children,
}: {
  language: UiLanguage;
  children: ReactNode;
}) {
  return (
    <>
      <LanguageTexts language={language} />
      <LanguageProvider language={language}>{children}</LanguageProvider>
    </>
  );
}
