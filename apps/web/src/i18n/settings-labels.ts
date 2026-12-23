"use client";

import { isMadeModule } from "@crm/core/records/made-modules";
import { useMemo } from "react";
import { english, type MessageKey } from "./catalogs";
import { useUiTranslations } from "./client-provider";

const keys = new Map(Object.entries(english.settings.labels).map(([key, value]) => [value, key]));

/** Application-owned settings vocabulary only; call sites preserve customized labels and values. */
export function useSettingsLabel() {
  const t = useUiTranslations();
  // Stable until the language changes, so it can sit in effect and memo dependencies.
  return useMemo(
    () => (label: string) => {
      // A made module is listed under its API name; people see the one the organization gave it.
      if (isMadeModule(label)) return t(`metadata.modules.${label}.plural` as MessageKey);
      const key = keys.get(label);
      return key ? t(`settings.labels.${key}` as MessageKey) : label;
    },
    [t],
  );
}
