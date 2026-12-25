"use client";

import dynamic from "next/dynamic";
import type { UiLanguage } from "./resolve-language";

// A failure here is nobody's loss: `LanguageProvider` waits for the same file and asks for it again.
const Nothing = () => null;
const EnglishTexts = dynamic(() =>
  import("./texts-en").then(
    (texts) => texts.EnglishTexts,
    () => Nothing,
  ),
);
const TurkishTexts = dynamic(() =>
  import("./texts-tr").then(
    (texts) => texts.TurkishTexts,
    () => Nothing,
  ),
);

/**
 * Shows nothing. The server's page then names the file of this language, so the browser fetches it
 * beside the code instead of after it.
 */
export function LanguageTexts({ language }: { language: UiLanguage }) {
  return language === "tr" ? <TurkishTexts /> : <EnglishTexts />;
}
