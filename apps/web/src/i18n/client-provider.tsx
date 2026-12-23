"use client";

import { useRouter } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { createContext, type ReactNode, useContext, useEffect, useMemo } from "react";
import { UiProvider } from "@/components/ui/ui-provider";
import { hasUnsavedWork } from "@/lib/api/client/unsaved-work";
import { catalog, type MessageKey, type MessageValues, SAFE_ERROR, translator } from "./catalogs";
import { type ModuleNames, withModuleNames } from "./module-names";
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

/** Supplies the module names of the open organization to every label below it. */
export function ModuleNamesProvider({
  names,
  children,
}: {
  names: ModuleNames;
  children: ReactNode;
}) {
  return <ModuleNamesContext.Provider value={names}>{children}</ModuleNamesContext.Provider>;
}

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
  return useMemo(() => {
    const translate = withModuleNames(translator(language), names);
    return (key: MessageKey, values?: MessageValues) => translate(key, values);
  }, [language, names]);
}
