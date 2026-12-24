"use client";

import type { NameTranslations } from "@crm/core/translations/model";
import { useRouter } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { createContext, type ReactNode, use, useContext, useEffect, useMemo } from "react";
import { pendingTexts } from "#catalog-source";
import { UiProvider } from "@/components/ui/ui-provider";
import { hasUnsavedWork } from "@/lib/api/client/unsaved-work";
import { catalog, type MessageKey, type MessageValues, SAFE_ERROR, translator } from "./catalogs";
import { type ModuleNames, withModuleNames } from "./module-names";
import { ORIGINAL_NAMES, shownModuleNames, translatedRelatedList } from "./name-translations";
import type { UiLanguage } from "./resolve-language";

const LanguageContext = createContext<UiLanguage>("en");

async function sessionLives(): Promise<boolean> {
  try {
    const response = await fetch("/api/auth/get-session", { cache: "no-store" });
    return response.ok && Boolean(await response.json());
  } catch {
    return false;
  }
}

export function LanguageProvider({
  language,
  children,
}: {
  language: UiLanguage;
  children: ReactNode;
}) {
  const waiting = pendingTexts(language);
  if (waiting) use(waiting);
  const router = useRouter();
  useEffect(() => {
    document.documentElement.lang = language;
    let mounted = true;
    // After the session ended a refresh moves to sign-in and takes typed work with it, so with
    // such work on the page the session is asked first.
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      if (hasUnsavedWork() && !(await sessionLives())) return;
      if (mounted) router.refresh();
    };
    window.addEventListener("focus", refresh);
    return () => {
      mounted = false;
      window.removeEventListener("focus", refresh);
    };
  }, [language, router]);
  const messages = useMemo(() => catalog(language).messages, [language]);
  return (
    <LanguageContext.Provider value={language}>
      <NextIntlClientProvider
        locale={language}
        messages={messages}
        timeZone="UTC"
        onError={() => {}}
        getMessageFallback={() => SAFE_ERROR}
      >
        <UiProvider locale={language === "tr" ? "tr-TR" : "en-US"}>{children}</UiProvider>
      </NextIntlClientProvider>
    </LanguageContext.Provider>
  );
}

const ModuleNamesContext = createContext<ModuleNames | null>(null);
const NameTranslationsContext = createContext<NameTranslations | null>(null);

/** Supplies the names of the open organization, and its translations, to every label below it. */
export function ModuleNamesProvider({
  names,
  translations = null,
  children,
}: {
  names: ModuleNames;
  translations?: NameTranslations | null;
  children: ReactNode;
}) {
  return (
    <ModuleNamesContext.Provider value={names}>
      <NameTranslationsContext.Provider value={translations}>
        {children}
      </NameTranslationsContext.Provider>
    </ModuleNamesContext.Provider>
  );
}

/** Shows names as they are stored: around the screens that change the names themselves. */
export function OriginalNames({ children }: { children: ReactNode }) {
  return (
    <NameTranslationsContext.Provider value={ORIGINAL_NAMES}>
      {children}
    </NameTranslationsContext.Provider>
  );
}

export const useNameTranslations = () => useContext(NameTranslationsContext);

export const useModuleNames = () => useContext(ModuleNamesContext);

export function useUiLanguage() {
  return useContext(LanguageContext);
}

/**
 * Safe shared wrapper, including English ICU fallback under the English plural rules.
 * The function keeps its identity until the language changes: effects and memos depend on it,
 * and a new function per render made them run again after every answer they caused.
 */
export function useUiTranslations() {
  const language = useUiLanguage();
  const names = useModuleNames();
  const translations = useNameTranslations();
  return useMemo(() => {
    const translate = withModuleNames(
      translator(language),
      shownModuleNames(names, translations),
      (key) => translatedRelatedList(translations, key),
    );
    return (key: MessageKey, values?: MessageValues) => translate(key, values);
  }, [language, names, translations]);
}
