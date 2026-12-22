"use client";

import { useMemo } from "react";
import { english, type MessageKey } from "./catalogs";
import { useUiTranslations } from "./client-provider";

const keys = new Map(Object.entries(english.records.utilities).map(([key, value]) => [value, key]));

/** Translate only application-owned utility labels; never pass record values here. */
export function useUtilityLabel() {
  const t = useUiTranslations();
  // Stable until the language changes, so it can sit in effect and memo dependencies.
  return useMemo(
    () => (label: string) => {
      const key = keys.get(label);
      return key ? t(`records.utilities.${key}` as MessageKey) : label;
    },
    [t],
  );
}
