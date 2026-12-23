"use client";

import { useMemo } from "react";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import type { ValidationTexts } from "./form-validation";

/** Client-side validation sentences in the interface language. */
export function useValidationTexts(): ValidationTexts {
  const language = useUiLanguage();
  const t = useUiTranslations();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `t` changes identity every render; the language decides its output.
  return useMemo(
    () => ({
      empty: (label) => t("records.form.fieldRequired", { field: label }),
      format: (label) => t("recordUi.validation.invalidValue", { field: label }),
      uploading: (label) => t("recordUi.files.wait", { field: label }),
      lookup: (label) => t("recordUi.validation.chooseExistingRecord", { field: label }),
    }),
    [language],
  );
}
