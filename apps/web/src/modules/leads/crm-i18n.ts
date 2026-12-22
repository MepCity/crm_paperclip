import { useMemo } from "react";
import { type MessageKey, type MessageValues, translator } from "@/i18n/catalogs";
import { useUiLanguage } from "@/i18n/client-provider";
import type { ModuleScreenDefinition } from "../types";

/** Message lookup shared by the Leads, Contacts, Accounts and Deals screen definitions. */
export type CrmTranslate = (key: MessageKey, values?: MessageValues) => string;

/**
 * English lookup for the static module definitions; the shared screens translate the English
 * wording they know, and the module record screens rebuild their texts with `useCrmTranslate`.
 */
export const englishCrm: CrmTranslate = translator("en");

/** Stable interface-language lookup (memoised per language for definition rebuilds). */
export function useCrmTranslate(): CrmTranslate {
  const language = useUiLanguage();
  return useMemo(() => translator(language), [language]);
}

type DetailRules = ModuleScreenDefinition["detail"];

/**
 * Rebuilds the module's detail texts in the interface language; `texts` must be a stable,
 * module-level function so the definition stays memoised.
 */
export function useLocalizedDefinition<K extends keyof DetailRules>(
  definition: ModuleScreenDefinition,
  texts: (t: CrmTranslate) => Pick<DetailRules, K>,
): ModuleScreenDefinition {
  const t = useCrmTranslate();
  return useMemo(
    () => ({ ...definition, detail: { ...definition.detail, ...texts(t) } }),
    [definition, t, texts],
  );
}
