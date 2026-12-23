"use client";
import { useState } from "react";
import { supportedLanguage, type UiLanguage } from "@/i18n/resolve-language";
import { LanguageButtons } from "./language-buttons";

export default function LanguageButtonsDemo() {
  const [language, setLanguage] = useState<UiLanguage>("en");
  return (
    <LanguageButtons
      label="Language of the page"
      selected={language}
      action={(data) => setLanguage(supportedLanguage(data.get("language")) ?? "en")}
      className="flex gap-4"
    />
  );
}
