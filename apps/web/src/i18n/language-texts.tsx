"use client";

import dynamic from "next/dynamic";
import type { UiLanguage } from "./resolve-language";

const EnglishTexts = dynamic(() => import("./texts-en").then((texts) => texts.EnglishTexts));
const TurkishTexts = dynamic(() => import("./texts-tr").then((texts) => texts.TurkishTexts));

/**
 * Shows nothing. The server's page then names the file of this language, so the browser fetches it
 * beside the code instead of after it.
 */
export function LanguageTexts({ language }: { language: UiLanguage }) {
  return language === "tr" ? <TurkishTexts /> : <EnglishTexts />;
}
