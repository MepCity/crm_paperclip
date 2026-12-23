"use client";

import { useMemo } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";

/** What a state of a process is called: the name of the value of its field, in the language. */
export function useStateName() {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  return useMemo(
    () =>
      (
        { module, field }: { module: string; field: string },
        { value, label }: { value: string; label: string },
      ): string =>
        value
          ? display.getPicklistOptionLabel(module, field, {
              storedValue: value,
              displayValue: label,
            })
          : t("blueprints.noField"),
    [display, t],
  );
}
