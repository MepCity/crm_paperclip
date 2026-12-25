"use client";

import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { usePermissions } from "@/lib/access";
import { useMadeModules } from "@/lib/made-modules-context";
import { getModuleEntries } from "@/modules/directory";

/** Modules a shortcut can lead to: those the person may open, by their shown names. */
export function useTabNames(): ReadonlyMap<string, string> {
  const adapter = useMetadataDisplayAdapter();
  const permissions = usePermissions();
  const made = useMadeModules();
  const opens = (name: string) => permissions?.modules[name]?.view !== false;
  return new Map([
    ...getModuleEntries()
      .filter(({ apiName }) => opens(apiName))
      .map(
        ({ apiName, pluralLabel }) =>
          [apiName, adapter.getModulePlural(apiName, pluralLabel)] as const,
      ),
    ...made
      .filter(({ apiName, hidden }) => !hidden && opens(apiName))
      .map(({ apiName, plural }) => [apiName, plural] as const),
  ]);
}

/** The name of an action; null for a module the person cannot open. */
export function useActionName(): (action: string) => string | null {
  const t = useUiTranslations();
  const tabs = useTabNames();
  return (action) =>
    action.startsWith("tab:")
      ? (tabs.get(action.slice(4)) ?? null)
      : t(`display.shortcut.action.${action}` as MessageKey);
}
